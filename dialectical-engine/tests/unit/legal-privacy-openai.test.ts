import { describe, expect, it } from "vitest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { legalText, sectionBody } from "../support/legalText.js";

/**
 * The Privacy Policy says that one AI model reaches us from OpenAI, under a contract with its company in Ireland: what it
 * receives, that its terms do not allow training, how long it keeps the text, and what the transfer to the United States
 * rests on. NanoGPT, which served that model before, is named nowhere. Amazon stays only where it sends account emails
 * (Amazon Simple Email Service): it serves no model.
 *
 * English is pinned word for word. Every one of the 35 languages carries the paragraph on OpenAI where English has it and
 * names Amazon as often as English (company names are not translated). No language names the model, so the text stays
 * true when the model changes.
 */

const draft = (code: string): string => legalText("PRIVACY", code);
const paragraphs = (body: string): string[] => body.split("\n").filter((line) => line.trim() !== "");
/** Each sentence of a text: a full stop, question or exclamation mark, then a capital letter or a bold run. */
const sentences = (text: string): string[] => text.split("\n").flatMap((line) => line.split(/(?<=[.!?])\s+(?=[A-Z*])/u));

/** English, word for word: section 5's paragraph on OpenAI. The Terms carry the same one. */
const OPENAI =
  "**A debate model through OpenAI.** OpenAI, run for customers in Europe by OpenAI Ireland Limited, serves one of the AI models that write and judge a debate. In debates that search the web it can also read the pages a search found: it then receives your question, the answer being examined, the text of those pages and, if the debate was asked for a particular thing, a line saying what that is. It can also run one of the checks described above when the AI that normally runs it does not answer. Under its terms OpenAI does not train models on the text. It keeps the text for up to 30 days to detect misuse, and longer only when the law requires it. Like every AI provider, OpenAI never receives your email address, your account or session identifiers, your IP address or your payment details.";
/** English, word for word: the other approved sentences, each with the place it stands in. */
const SUMMARY = "Your questions go to the AI providers listed in our Register, mainly DeepInfra, in the United States, Anthropic and OpenAI. Their terms do not allow them to train models on what you write.";
const SECTION_4 = "We do not use your content to train models, and the terms of DeepInfra, Anthropic and OpenAI do not allow them to; section 5 says what the web search provider may do with the search phrases the models write.";
const TRAINING = "**Training and retention are different things.** The terms of DeepInfra, Anthropic and OpenAI do not allow them to use your content to train or improve their models. We have checked this in the terms each of them publishes for its customers; the Register shows the result for each provider, and when we checked. Web search is different, and the paragraph on Perplexity above says how.";
const TRANSFERS = "today DeepInfra, Anthropic and Perplexity each rely on the standard contractual clauses, which are part of their terms. Our contract with OpenAI is with its company in Ireland. When that company sends the text to OpenAI in the United States, it relies on the European Commission's standard contractual clauses or an adequacy decision. Where we have not confirmed a provider's mechanism, the Register says so.";
/**
 * Every English sentence that names Amazon: the ones on emails, which Amazon Simple Email Service sends (account emails,
 * and the report when the person asks for it by email), and nothing else since both texts started again at 1.0 (owner's
 * decision of 4 December 2026), when the change summaries that named it left.
 */
const AMAZON_SENTENCES = [
  "Amazon Simple Email Service, under our contract with Amazon Web Services EMEA SARL in Luxembourg, sends account emails, including the 6-digit codes for signing in or confirming an action, the notice of a sign-in made with such a code, and the emails that tell you of a moderation decision or answer a report you made: they say what was done, when, the rule we relied on and how to challenge it, with a link, and the facts and the words stay in your account; where Amazon handles that data in the United States, the transfer relies on the EU standard contractual clauses in Amazon's data-processing terms.",
  "When you ask for your report by email, Amazon Simple Email Service also carries the report itself, as a PDF attached to the email, to your account's address.",
  "Cloudflare runs the bot check on its own network, and Amazon may handle account emails in the United States.",
];

describe("Privacy Policy: one model reaches us from OpenAI", () => {
  it("English says it in the approved words, at the approved places", () => {
    const text = draft("en");
    for (const sentence of [OPENAI, SUMMARY, SECTION_4, TRAINING, TRANSFERS]) {
      expect(text.split(sentence), sentence.slice(0, 60)).toHaveLength(2);
    }
    expect(paragraphs(text).find((line) => line.startsWith("**In short.**")), "the summary").toContain(SUMMARY);
    expect(sectionBody(text, 4), "section 4").toContain(SECTION_4);
    const five = paragraphs(sectionBody(text, 5));
    expect(five.find((line) => line.startsWith("**Transfers outside the EEA.**")), "the transfers paragraph").toContain(TRANSFERS);
    expect(five.find((line) => line.startsWith("**Training and retention are different things.**"))!.startsWith(TRAINING), "the training paragraph").toBe(true);
    // The paragraph on OpenAI stands in section 5 after DeepInfra's and before Perplexity's.
    const leads = five.map((line) => /^\*\*([^*]+)\*\*/u.exec(line)?.[1]);
    const at = leads.indexOf("A debate model through OpenAI.");
    expect(leads[at - 1]).toBe("Debate models through DeepInfra.");
    expect(leads[at + 1]).toBe("Web search through Perplexity.");
    // Section 14 ends on the last-updated sentence alone: no change summary since 1.0.
    expect(paragraphs(sectionBody(text, 14)).at(-1)!.startsWith("This policy was last updated on "), "section 14's last paragraph").toBe(true);
    expect(paragraphs(sectionBody(text, 14)).at(-1), "and nothing after it").not.toContain("replaced version");
  });

  it("English names Amazon only where it sends account emails, never as serving a model or as an AI provider", () => {
    const text = draft("en");
    expect(sentences(text).filter((sentence) => sentence.includes("Amazon"))).toEqual(AMAZON_SENTENCES);
    expect(text).not.toMatch(/Amazon Bedrock|A debate model through Amazon|Anthropic and Amazon/u);
  });

  it.each(LOCALES.map(({ code }) => [code]))("%s: one paragraph on OpenAI where English has it, no NanoGPT, and Amazon named as in English", (code) => {
    const text = draft(code);
    const five = paragraphs(sectionBody(text, 5));
    const added = five.filter((line) => line.includes("OpenAI Ireland Limited"));
    expect(added, `${code}: one paragraph names OpenAI Ireland Limited`).toHaveLength(1);
    expect(added[0]!.startsWith("**"), `${code}: a bold lead-in`).toBe(true);
    const at = five.indexOf(added[0]!);
    expect(five[at - 1], `${code}: after DeepInfra's`).toContain("Deep Infra Inc.");
    expect(five[at + 1], `${code}: before Perplexity's`).toContain("Perplexity AI, Inc.");
    expect(text, `${code}: no NanoGPT`).not.toMatch(/nanogpt/iu);
    expect(text, `${code}: no paragraph on Amazon Bedrock`).not.toContain("Amazon Bedrock");
    // The four other places English names it: the summary, section 4, training and transfers.
    expect(paragraphs(text).filter((line) => line.includes("OpenAI")), `${code}: the five paragraphs that name OpenAI`).toHaveLength(5);
    // Company names are not translated, so each language names Amazon as often as English: the e-mail sentences.
    expect(text.match(/Amazon/gu), `${code}: Amazon, 6 times`).toHaveLength(6);
    expect(draft("en").match(/Amazon/gu), "English names Amazon 6 times").toHaveLength(6);
  });

  it.each(LOCALES.map(({ code }) => [code]))("%s: the policy names no model, and not OpenAI's own app", (code) => {
    expect(draft(code), code).not.toMatch(/\bGPT|ChatGPT|Luna/u);
  });
});
