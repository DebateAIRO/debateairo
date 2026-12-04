import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { NANOGPT_PROVIDER } from "../../apps/ui/lib/legal/pages.js";
import { legalText, sectionBody } from "../support/legalText.js";

/**
 * The Terms of Service say, in section 8, that the AI model made by OpenAI reaches us through NanoGPT, a company in the
 * United States that does not run the model itself but passes the text to another company, and what we have and have
 * not confirmed about it. Amazon does not serve that model to us, so no sentence of the Terms names Amazon at all, except
 * the change summary saying they no longer do.
 *
 * English is pinned word for word, as the owner approved it, and names the company the Register's entry names. Every one
 * of the 35 languages carries the paragraph on NanoGPT where English has it, no paragraph on Amazon Bedrock, Amazon only
 * in the change summary, as English does (company names are not translated), and a newest change summary that names
 * NanoGPT. No language names the model, so the text stays true when the model changes.
 */

const root = process.cwd();
const draft = (code: string): string => legalText("TERMS", code);
const register = JSON.parse(readFileSync(resolve(root, "apps/ui/messages/en/legal.json"), "utf8")) as Record<string, string>;
const paragraphs = (body: string): string[] => body.split("\n").filter((line) => line.trim() !== "");
/** Each sentence of a text: a full stop, question or exclamation mark, then a capital letter or a bold run. */
const sentences = (text: string): string[] => text.split("\n").flatMap((line) => line.split(/(?<=[.!?])\s+(?=[A-Z*])/u));
/** The opening paragraph of Annex A, before its first part. */
const annexOpening = (text: string): string => paragraphs(text.slice(text.indexOf("## Annex A ")))[1]!;

/**
 * English, word for word: section 8's paragraph on NanoGPT, the Privacy Policy's shortened. Terms 1.4 opens it with "A
 * model through NanoGPT": it can write and judge a debate and, in debates that search the web, read the pages found.
 */
const NANOGPT =
  "**A model through NanoGPT.** A model made by OpenAI is served through **NanoGPT** (NanoGPT LLC, United States), which is listed in the Provider Register. It can write and judge a debate and, in debates that search the web, read the pages a search found. NanoGPT does not run the model itself: it passes the text to another company that does, and it has not told us which company or in which country. The company may be OpenAI itself. We have written to NanoGPT to ask. NanoGPT says that it does not keep the text and does not train models on it, and we have set our access so that a request goes only to a company that declares it keeps no prompts and no answers, or the request fails. NanoGPT cannot inspect that company, so we treat this as declared, not confirmed, and the same holds for training by that company. NanoGPT never receives your email address, your account identifiers, your session records or your payment details.";
/** English, word for word: the other approved sentences. */
const SUMMARY = "The terms of DeepInfra and Anthropic do not allow them to train models on it. One model reaches us through NanoGPT; section 8 says what we have not yet confirmed about it.";
const TRAINING = "**We do not train on your content.** The terms of DeepInfra and Anthropic do not allow them to use your content to train or improve their models either. We have checked this in the terms each of them publishes for its customers; the Provider Register shows the result for each provider, and when we checked. Web search is different, and so is NanoGPT; the paragraphs on them below say how.";
const ANNEX = "Where this annex says that our AI providers are bound by a contract that protects your data, NanoGPT is the exception for now: section 8 says what we have asked it for.";
/** Terms 1.5's summary opens the history paragraph; 1.3's, on NanoGPT, follows it. */
const NEWEST = "Version 1.5 replaced version 1.4: ";
const CHANGE = "Version 1.3 replaced version 1.2: section 8 now says that the model made by OpenAI is served through NanoGPT, a company in the United States that passes the text to another company, and what we have and have not confirmed about it. It no longer says that Amazon serves that model. The summary and Annex A were changed to match. Version 1.2 replaced version 1.1: ";

describe("Terms of Service: the model made by OpenAI reaches us through NanoGPT", () => {
  it("English says it in the approved words, at the approved places", () => {
    const text = draft("en");
    for (const sentence of [NANOGPT, SUMMARY, TRAINING, ANNEX, CHANGE]) {
      expect(text.split(sentence), sentence.slice(0, 60)).toHaveLength(2);
    }
    expect(paragraphs(text).find((line) => line.startsWith("**In short.**")), "the summary").toContain(SUMMARY);
    const eight = paragraphs(sectionBody(text, 8));
    expect(eight, "the training paragraph, in section 8").toContain(TRAINING);
    // The paragraph on NanoGPT stands in section 8 where Amazon's stood: after DeepInfra's and before Perplexity's.
    const leads = eight.map((line) => /^\*\*([^*]+)\*\*/u.exec(line)?.[1]);
    const at = leads.indexOf("A model through NanoGPT.");
    expect(leads[at - 1]).toBe("Debate models through DeepInfra.");
    expect(leads[at + 1]).toBe("Web search through Perplexity.");
    // Annex A's opening paragraph ends with the exception, before its first part.
    expect(annexOpening(text).endsWith(` ${ANNEX}`), "the last sentence of Annex A's opening paragraph").toBe(true);
    // Section 14: 1.5's summary opens the history paragraph, and 1.3's follows it.
    const history = paragraphs(sectionBody(text, 14)).at(-1)!;
    expect(history.startsWith(NEWEST), "1.5's summary comes first").toBe(true);
    expect(history.indexOf(CHANGE), "1.3's summary follows 1.5's").toBeGreaterThan(0);
  });

  it("English names Amazon only in the change summary that says the Terms no longer name it as serving the model", () => {
    const text = draft("en");
    expect(sentences(text).filter((sentence) => sentence.includes("Amazon"))).toEqual(["It no longer says that Amazon serves that model."]);
  });

  it("English names the company the Register's entry names, where the Register says it is", () => {
    expect(NANOGPT).toContain(`**NanoGPT** (${NANOGPT_PROVIDER.entity}, ${register[NANOGPT_PROVIDER.homeCountryKey]})`);
    // The Register marks retention and training as not confirmed; the Terms call them declared, not confirmed.
    expect([NANOGPT_PROVIDER.zeroRetention, NANOGPT_PROVIDER.training]).toEqual(["unconfirmed", "unconfirmed"]);
    expect(NANOGPT).toContain("we treat this as declared, not confirmed, and the same holds for training by that company");
  });

  it.each(LOCALES.map(({ code }) => [code]))("%s: one paragraph on NanoGPT where English has it, none on Amazon Bedrock, and Amazon named as in English", (code) => {
    const text = draft(code);
    const eight = paragraphs(sectionBody(text, 8));
    const added = eight.filter((line) => line.includes("NanoGPT LLC"));
    expect(added, `${code}: one paragraph names NanoGPT LLC`).toHaveLength(1);
    expect(added[0]!.startsWith("**"), `${code}: a bold lead-in`).toBe(true);
    const at = eight.indexOf(added[0]!);
    expect(eight[at - 1], `${code}: after DeepInfra's`).toContain("Deep Infra Inc.");
    expect(eight[at + 1], `${code}: before Perplexity's`).toContain("Perplexity AI, Inc.");
    expect(text, `${code}: no paragraph on Amazon Bedrock`).not.toContain("Amazon Bedrock");
    // Company names are not translated, so each language names Amazon as often as English: the change summary only.
    expect(text.match(/Amazon/gu), `${code}: Amazon, 1 times`).toHaveLength(1);
    expect(draft("en").match(/Amazon/gu), "English names Amazon 1 times").toHaveLength(1);
    // The newest change summary names NanoGPT.
    expect(paragraphs(sectionBody(text, 14)).at(-1), `${code}: section 14 names NanoGPT`).toContain("NanoGPT");
  });

  // "NanoGPT" is a company name; a word starting "GPT" would be the model's.
  it.each(LOCALES.map(({ code }) => [code]))("%s: the Terms name no model, and not OpenAI's own app", (code) => {
    expect(draft(code), code).not.toMatch(/\bGPT|ChatGPT|Luna/u);
  });
});
