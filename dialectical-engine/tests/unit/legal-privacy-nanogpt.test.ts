import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { NANOGPT_PROVIDER } from "../../apps/ui/lib/legal/pages.js";
import { legalText, sectionBody } from "../support/legalText.js";

/**
 * The Privacy Policy says that the AI model made by OpenAI reaches us through NanoGPT, a company in the United States
 * that does not run the model itself but passes the text to another company, and what we have and have not confirmed
 * about it. Amazon does not serve that model to us, so no sentence names Amazon as serving a model or as an AI provider;
 * Amazon stays only where it sends account emails (Amazon Simple Email Service), which is another service.
 *
 * English is pinned word for word, as the owner approved it, and says of NanoGPT what the Register's entry says, so the
 * policy and the Register cannot drift apart. Every one of the 35 languages carries the paragraph on NanoGPT where
 * English has it, no paragraph on Amazon Bedrock, Amazon as often as English names it (company names are not
 * translated), and a newest change summary that names NanoGPT. No language names the model, so the text stays true when
 * the model changes.
 */

const root = process.cwd();
const draft = (code: string): string => legalText("PRIVACY", code);
const register = JSON.parse(readFileSync(resolve(root, "apps/ui/messages/en/legal.json"), "utf8")) as Record<string, string>;
const paragraphs = (body: string): string[] => body.split("\n").filter((line) => line.trim() !== "");
/** Each sentence of a text: a full stop, question or exclamation mark, then a capital letter or a bold run. */
const sentences = (text: string): string[] => text.split("\n").flatMap((line) => line.split(/(?<=[.!?])\s+(?=[A-Z*])/u));
/** The opening paragraph of Annex B, before its first part. */
const annexOpening = (text: string): string => paragraphs(text.slice(text.indexOf("## Annex B ")))[1]!;

/**
 * English, word for word: section 5's paragraph on NanoGPT. Privacy 1.6 opens it with "A model through NanoGPT": it can
 * write and judge a debate and, in debates that search the web, be one of the models that read the pages a search found.
 */
const NANOGPT =
  "**A model through NanoGPT.** A model made by OpenAI is served through NanoGPT, run by NanoGPT LLC in the United States. It can write and judge a debate. In debates that search the web it can also be one of the models that read the pages a search found: it then receives your question, the answer being examined and the text of those pages. NanoGPT does not run the model itself: it passes the text to another company that does. NanoGPT has not told us which company that is or in which country it runs the model, and it cannot keep this model inside the European Union. The company may be OpenAI itself. We have written to NanoGPT to ask, and the Register shows what we know. NanoGPT says that it does not keep the text and does not train models on it. We have set our access so that a request goes only to a company that declares it keeps no prompts and no answers, or the request fails. NanoGPT cannot inspect that company, so we treat this as declared, not confirmed, and the same holds for training by that company. Some companies on this path check every request for child sexual abuse material and may keep a request they flag, where the law requires it. Like every AI provider, NanoGPT never receives your email address, your account or session identifiers, your IP address or your payment details. It is listed in the Register, and the transfer rules below apply to it.";
/** English, word for word: the other approved sentences, each with the place it stands in. */
const SUMMARY = "The terms of DeepInfra and Anthropic do not allow them to train models on what you write. One model reaches us through NanoGPT; section 5 says what we have not yet confirmed about it.";
const SECTION_4 = "We do not use your content to train models, and the terms of DeepInfra and Anthropic do not allow them to; section 5 says what we have not yet confirmed for NanoGPT, and what the web search provider may do with the search phrases the models write.";
const TRAINING = "**Training and retention are different things.** The terms of DeepInfra and Anthropic do not allow them to use your content to train or improve their models. We have checked this in the terms each of them publishes for its customers; the Register shows the result for each provider, and when we checked. NanoGPT is different: it says that it does not train on your content itself, but it passes the text to another company, and we have not confirmed that company's terms; the paragraph on NanoGPT above says what we know. Web search is different, and the paragraph on Perplexity above says how.";
const TRANSFERS = "today DeepInfra, Anthropic and Perplexity each rely on the standard contractual clauses, which are part of their terms. For NanoGPT we have not confirmed a mechanism yet: its published terms name none, and we have asked it for its data processing agreement. Where we have not confirmed a provider's mechanism, the Register says so.";
const ANNEX = "Where this annex says that our AI providers are bound by a contract that protects your data, or names the countries they are in, NanoGPT is the exception for now: section 5 says what we have asked it for.";
const CHANGE = "Version 1.5 replaced version 1.4: section 5 now says that the model made by OpenAI is served through NanoGPT, a company in the United States that passes the text to another company, and what we have and have not confirmed about it. It no longer says that Amazon serves that model. The summary, section 4 and Annex B were changed to match. ";
/**
 * Every English sentence that names Amazon: the ones on emails, which Amazon Simple Email Service sends (account emails,
 * and the report when the person asks for it by email), and the change summary's two (the policy no longer names Amazon
 * as serving the model; the report by email).
 */
const AMAZON_SENTENCES = [
  "Amazon Simple Email Service, under our contract with Amazon Web Services EMEA SARL in Luxembourg, sends account emails, including the 6-digit codes for signing in or confirming an action, the notice of a sign-in made with such a code, and the emails that tell you of a moderation decision or answer a report you made: they say what was done, when, the rule we relied on and how to challenge it, with a link, and the facts and the words stay in your account; where Amazon handles that data in the United States, the transfer relies on the EU standard contractual clauses in Amazon's data-processing terms.",
  "When you ask for your report by email, Amazon Simple Email Service also carries the report itself, as a PDF attached to the email, to your account's address.",
  "Cloudflare runs the bot check on its own network, and Amazon may handle account emails in the United States.",
  "It no longer says that Amazon serves that model.",
  "Sections 2, 5, 7 and 10 now say that, when you ask for it, we email you your report as a PDF through Amazon Simple Email Service, what we keep about that request and for how long, and that your export holds it."
];

describe("Privacy Policy: the model made by OpenAI reaches us through NanoGPT", () => {
  it("English says it in the approved words, at the approved places", () => {
    const text = draft("en");
    for (const sentence of [NANOGPT, SUMMARY, SECTION_4, TRAINING, TRANSFERS, ANNEX, CHANGE]) {
      expect(text.split(sentence), sentence.slice(0, 60)).toHaveLength(2);
    }
    expect(paragraphs(text).find((line) => line.startsWith("**In short.**")), "the summary").toContain(SUMMARY);
    expect(sectionBody(text, 4), "section 4").toContain(SECTION_4);
    const five = paragraphs(sectionBody(text, 5));
    expect(five.find((line) => line.startsWith("**Transfers outside the EEA.**")), "the transfers paragraph").toContain(TRANSFERS);
    expect(five.find((line) => line.startsWith("**Training and retention are different things.**"))!.startsWith(TRAINING), "the training paragraph").toBe(true);
    // The paragraph on NanoGPT stands in section 5 where Amazon's stood: after DeepInfra's and before Perplexity's.
    const leads = five.map((line) => /^\*\*([^*]+)\*\*/u.exec(line)?.[1]);
    const at = leads.indexOf("A model through NanoGPT.");
    expect(leads[at - 1]).toBe("Debate models through DeepInfra.");
    expect(leads[at + 1]).toBe("Web search through Perplexity.");
    // Annex B's opening paragraph ends with the exception, before its first part.
    expect(annexOpening(text).endsWith(` ${ANNEX}`), "the last sentence of Annex B's opening paragraph").toBe(true);
    // Section 14: 1.5's summary comes first, right after the last-updated sentence.
    expect(paragraphs(sectionBody(text, 14)).at(-1)!.startsWith("This policy was last updated on "), "section 14's last paragraph").toBe(true);
    expect(paragraphs(sectionBody(text, 14)).at(-1)!.indexOf(CHANGE), "1.5's summary, after the last-updated sentence").toBeGreaterThan(0);
  });

  it("English names Amazon only where it sends account emails, never as serving a model or as an AI provider", () => {
    const text = draft("en");
    expect(sentences(text).filter((sentence) => sentence.includes("Amazon"))).toEqual(AMAZON_SENTENCES);
    expect(text).not.toMatch(/Amazon Bedrock|A debate model through Amazon|Anthropic and Amazon/u);
  });

  it("English says of NanoGPT what the Register's entry says", () => {
    const text = draft("en");
    expect(NANOGPT, "the company the Register names").toContain(`run by ${NANOGPT_PROVIDER.entity} in the ${register[NANOGPT_PROVIDER.homeCountryKey]}`);
    // The Register marks retention and training as not confirmed; the policy calls them declared, not confirmed.
    expect([NANOGPT_PROVIDER.zeroRetention, NANOGPT_PROVIDER.training]).toEqual(["unconfirmed", "unconfirmed"]);
    expect(NANOGPT).toContain("we treat this as declared, not confirmed, and the same holds for training by that company");
    // Both say we have written to NanoGPT, and that the model cannot be kept inside the European Union.
    expect(register[NANOGPT_PROVIDER.locationKey]).toContain("we have written to NanoGPT");
    expect(register[NANOGPT_PROVIDER.locationKey]).toContain("cannot be kept inside the European Union");
    expect(NANOGPT).toContain("We have written to NanoGPT to ask");
    // The transfer mechanism: not confirmed, and we have asked for the data processing agreement, in both.
    expect(register[NANOGPT_PROVIDER.basisKey]).toMatch(/^Not confirmed\. .*data processing agreement/u);
    expect(text).toContain("For NanoGPT we have not confirmed a mechanism yet: its published terms name none, and we have asked it for its data processing agreement.");
  });

  it.each(LOCALES.map(({ code }) => [code]))("%s: one paragraph on NanoGPT where English has it, none on Amazon Bedrock, and Amazon named as in English", (code) => {
    const text = draft(code);
    const five = paragraphs(sectionBody(text, 5));
    const added = five.filter((line) => line.includes("NanoGPT LLC"));
    expect(added, `${code}: one paragraph names NanoGPT LLC`).toHaveLength(1);
    expect(added[0]!.startsWith("**"), `${code}: a bold lead-in`).toBe(true);
    const at = five.indexOf(added[0]!);
    expect(five[at - 1], `${code}: after DeepInfra's`).toContain("Deep Infra Inc.");
    expect(five[at + 1], `${code}: before Perplexity's`).toContain("Perplexity AI, Inc.");
    expect(text, `${code}: no paragraph on Amazon Bedrock`).not.toContain("Amazon Bedrock");
    // Company names are not translated, so each language names Amazon as often as English: the e-mail sentences and the change summary.
    expect(text.match(/Amazon/gu), `${code}: Amazon, 8 times`).toHaveLength(8);
    expect(draft("en").match(/Amazon/gu), "English names Amazon 8 times").toHaveLength(8);
    // The newest change summary names NanoGPT.
    expect(paragraphs(sectionBody(text, 14)).at(-1), `${code}: section 14 names NanoGPT`).toContain("NanoGPT");
  });

  // "NanoGPT" is a company name; a word starting "GPT" would be the model's.
  it.each(LOCALES.map(({ code }) => [code]))("%s: the policy names no model, and not OpenAI's own app", (code) => {
    expect(draft(code), code).not.toMatch(/\bGPT|ChatGPT|Luna/u);
  });
});
