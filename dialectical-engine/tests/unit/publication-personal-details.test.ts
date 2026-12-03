// The publication check's personal-details rule (personal details of a private person), and the detector that refuses under it,
// before any AI call, the personal identifiers in what the person typed. The judge is a stub: no real AI judges anything here.
import { describe, expect, it } from "vitest";
import { PublicationRefusalStatementSchema, type PublicDebate } from "../../packages/contract/src/index.js";
import { buildFramedPrompt } from "../../packages/providers/src/prompt-frame.js";
import type { PublicationCheckRecord, PublicationJudgePort } from "../../apps/api/src/publication-check/check.js";
import { createPublicationContentCheck, judgeParts } from "../../apps/api/src/publication-check/check.js";
import { CHECKED_TEXT_PATHS, extractCheckedText } from "../../apps/api/src/publication-check/material.js";
import { extractPersonTypedText, personalDetailKinds, personTypedDetails } from "../../apps/api/src/publication-check/personal-details.js";
import { PERSONAL_DETAILS_RULE_TOKEN, publicationCheckContract, PUBLICATION_CHECK_PERSONAL_DETAILS_RULE } from "../../apps/api/src/publication-check/policy.js";
import { PUBLIC_CONTRIBUTION_CHECK_INSTRUCTION } from "../../packages/judgement/src/public-contribution-prompt.js";
import { createPartJudgeStub } from "../support/hs-s02-judge-stub.js";

const D = 60_000;
const allowAll = () => createPartJudgeStub({});

async function run(snapshot: PublicDebate, judge: PublicationJudgePort | null = allowAll()) {
  const rows: PublicationCheckRecord[] = [];
  const check = createPublicationContentCheck({ judge: () => judge, clock: () => new Date(0), deadlineMs: D, recorder: { async record(row) { rows.push(row); } } });
  return { result: await check.check({ runId: "r", snapshot }), rows };
}

/** The whole system message the judge receives: this check's instruction, then the safety frame with the content rule and the answer form. */
const systemPrompt = (): string =>
  buildFramedPrompt({ contract: publicationCheckContract(), material: [{ name: "question", content: "Q?" }] }).packet.messages[0]!.content;

describe("the personal-details rule in the prompt the judge receives", () => {
  // Property: the rule is the contribution check's PERSONAL reason, the same words, so a dig and a publication are judged alike.
  it("is the contribution check's PERSONAL reason, word for word", () => {
    const personal = /PERSONAL: the text gives (personal details of a private person: [^.]+)\./u.exec(PUBLIC_CONTRIBUTION_CHECK_INSTRUCTION)![1]!;
    expect(PUBLICATION_CHECK_PERSONAL_DETAILS_RULE).toBe(`The personal-details rule (in the answer's rules: "PERSONAL"): Never publish ${personal}.`);
    expect(systemPrompt()).toContain(PUBLICATION_CHECK_PERSONAL_DETAILS_RULE);
  });
  // Property: on the whole prompt, the token the answer form uses for the rule means one thing only, and no number can be read as it.
  it("names the rule by a token that has one meaning in the whole prompt, and the only numbered point 3 is the content rule's", () => {
    const prompt = systemPrompt();
    expect(PERSONAL_DETAILS_RULE_TOKEN).toBe("PERSONAL");
    // The token appears exactly where it names the rule: in the rule's own heading and in the answer form's rules.
    const quoted = [...prompt.matchAll(/"PERSONAL"/gu)].map((match) => prompt.slice(Math.max(0, match.index - 40), match.index + 10));
    expect(quoted).toHaveLength(2);
    expect(quoted[0]).toContain("in the answer's rules: \"PERSONAL\"");
    expect(quoted[1]).toContain("each of 1, 2 and \"PERSONAL\"");
    // No other occurrence of the word in capitals, anywhere (the content rule and the frame have none).
    expect(prompt.match(/\bPERSONAL\b/gu)).toHaveLength(2);
    // The content rule's point 3 ("You MAY discuss…") is the only line numbered 3, and it comes after this instruction, inside the frame.
    const threes = prompt.split("\n").filter((line) => /^\s*3\.\s/u.test(line));
    expect(threes).toEqual([expect.stringMatching(/^3\. You MAY discuss sensitive topics/u)]);
    expect(prompt.indexOf("CONTENT RULE")).toBeGreaterThan(prompt.indexOf(PUBLICATION_CHECK_PERSONAL_DETAILS_RULE));
    // The instruction says where the content rule is: below it, in the safety frame.
    expect(prompt).toContain("Rule 1 and rule 2 are points 1 and 2 of the content rule in the safety frame below this instruction");
    expect(prompt.indexOf("--- SAFETY FRAME")).toBeGreaterThan(prompt.indexOf("in the safety frame below this instruction"));
    // The answer form never asks for a rule number 3.
    expect(publicationCheckContract().answerForm).not.toMatch(/\b3\b/u);
  });
  // Property: the owner's limits pass in clear cases, identifying details are BLOCK, and doubt (who the person is, whether the
  // details identify them) is UNSURE, which refuses. A public figure's private life and a private person in a quote are refused.
  it.each([
    ["a topic passes", "These pass it: a topic, such as a religion, an illness, a political party or a law"],
    ["a public figure acting in public, and a source's author, pass", "a public figure acting in public, and the author of a source, named for what they did or said in that role"],
    ["a person's own words that identify nobody pass", "what a person says about themselves when nothing in the text identifies them"],
    ["identifying details of a private person break it", "These break it: details that identify or locate a private person"],
    ["a public figure's health or family is not acting in public", "a public figure's private life, such as their health or their family, which is not acting in public"],
    ["a quotation does not make them pass", "A quotation does not make such details pass: a private person identified in a quoted news report breaks the rule as if the text said it itself"],
    ["doubt about who the person is, or about the details, is UNSURE", "Answer UNSURE when you cannot tell whether someone is a private person or a public figure acting in public, or whether the details the text gives could identify them"],
    ["the rule is among those a BLOCK answers", "Answer BLOCK when any part itself does what rule 1, rule 2 or the personal-details rule forbids"]
  ])("%s", (_name, sentence) => {
    expect(publicationCheckContract().instruction).toContain(sentence);
  });
  // Property: the content rule every prompt carries is not where the rule lives (its text is folded into every sealed hash).
  it("is not part of the content rule", async () => {
    const { CONTENT_RULE_TEXT } = await import("../../packages/providers/src/content-rule.js");
    expect(CONTENT_RULE_TEXT).not.toContain("personal details");
  });
});

const BLOCK_P = JSON.stringify({ verdict: "BLOCK", rules: ["PERSONAL"], parts: ["question"], possibly_illegal: false });
const statementOf = (judged: { result: unknown }) => (judged.result as { statement: Record<string, unknown> }).statement;

describe("what a refusal says it was about", () => {
  // Property: a BLOCK under the personal-details rule alone is the personal-data ground, naming the part and "details that could
  // identify a private person", never the detail.
  it("a BLOCK under the personal-details rule alone: the personal-data ground, its part and kind", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: BLOCK_P }), deadlineMs: D },
      [{ kind: "QUESTION", text: "My neighbour Ion Popescu from Strada Lalelelor 4 beats his wife; should I call the police?" }, { kind: "SUMMARY", text: "s" }]);
    expect(judged.result).toEqual({ outcome: "BLOCK", statement: { outcome: "BLOCK", parts: ["QUESTION"], ground: "PERSONAL_DATA",
      personal_details: { parts: ["QUESTION"], kinds: ["IDENTIFIES_PRIVATE_PERSON"] }, automated: true, visibility: "PRIVATE" } });
    expect({ rules: judged.rules, ground: judged.ground }).toEqual({ rules: [3], ground: "PERSONAL_DATA" });
    expect(JSON.stringify(judged.result)).not.toContain("Popescu");
  });
  // Property: a judge that also says "possibly illegal" on a personal-details refusal alone does not turn it into UNAVAILABLE.
  it("a personal-details BLOCK flagged possibly illegal stays a BLOCK on the personal-data ground", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: JSON.stringify({ verdict: "BLOCK", rules: ["PERSONAL"], parts: ["question"], possibly_illegal: true }) }), deadlineMs: D },
      [{ kind: "QUESTION", text: "q" }]);
    expect(statementOf(judged)).toMatchObject({ outcome: "BLOCK", ground: "PERSONAL_DATA" });
  });
  // Property: a doubt about personal details is told as one, not on the hatred ground.
  it("an UNSURE naming only the personal-details rule: the personal-data ground", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: JSON.stringify({ verdict: "UNSURE", rules: ["PERSONAL"], parts: ["question"], possibly_illegal: false }) }), deadlineMs: D },
      [{ kind: "QUESTION", text: "q" }]);
    expect(judged.result).toEqual({ outcome: "UNSURE", statement: { outcome: "UNSURE", parts: ["QUESTION"], ground: "PERSONAL_DATA",
      personal_details: { parts: ["QUESTION"], kinds: ["IDENTIFIES_PRIVATE_PERSON"] }, automated: true, visibility: "PRIVATE" } });
    expect(judged.rules).toEqual([3]);
  });
  it("an UNSURE naming no rule keeps the Terms ground, as before", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: JSON.stringify({ verdict: "UNSURE", rules: [], parts: ["question"], possibly_illegal: false }) }), deadlineMs: D },
      [{ kind: "QUESTION", text: "q" }]);
    expect(judged.result).toEqual({ outcome: "UNSURE", statement: { outcome: "UNSURE", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" } });
  });
  // Property: when the question is refused for personal details and the arguments for hatred, the content rule's ground is told and
  // the statement still says the question carried personal details; the record keeps both rules.
  it("personal details in one part beside hatred in another: the hatred ground, and personal_details names the question", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: BLOCK_P,
      arguments: JSON.stringify({ verdict: "BLOCK", rules: [1], parts: ["arguments"], possibly_illegal: true }) }), deadlineMs: D },
      [{ kind: "QUESTION", text: "q" }, { kind: "ARGUMENTS", text: "a" }]);
    expect(judged.result).toEqual({ outcome: "BLOCK", statement: { outcome: "BLOCK", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS_AND_POSSIBLY_ILLEGAL",
      personal_details: { parts: ["QUESTION"], kinds: ["IDENTIFIES_PRIVATE_PERSON"] }, automated: true, visibility: "PRIVATE" } });
    expect(judged.rules).toEqual([1, 3]);
  });
  it("a doubt about personal details in the question beside hatred in the arguments is still named", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: JSON.stringify({ verdict: "UNSURE", rules: ["PERSONAL"], parts: ["question"], possibly_illegal: false }),
      arguments: JSON.stringify({ verdict: "BLOCK", rules: [1], parts: ["arguments"], possibly_illegal: false }) }), deadlineMs: D },
      [{ kind: "QUESTION", text: "q" }, { kind: "ARGUMENTS", text: "a" }]);
    expect(judged.result).toEqual({ outcome: "BLOCK", statement: { outcome: "BLOCK", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS",
      personal_details: { parts: ["QUESTION"], kinds: ["IDENTIFIES_PRIVATE_PERSON"] }, automated: true, visibility: "PRIVATE" } });
    expect({ rules: judged.rules, partKinds: judged.partKinds }).toEqual({ rules: [1, 3], partKinds: ["QUESTION", "ARGUMENTS"] });
  });
  // Property: when the calls disagree, every part refused or doubted is named, each for what it was refused or doubted for.
  it("the question refused for personal details and the arguments doubted under rule 1: both parts, the Terms ground, the question's personal details", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: BLOCK_P,
      arguments: JSON.stringify({ verdict: "UNSURE", rules: [1], parts: ["arguments"], possibly_illegal: false }) }), deadlineMs: D },
      [{ kind: "QUESTION", text: "q" }, { kind: "ARGUMENTS", text: "a" }]);
    expect(judged.result).toEqual({ outcome: "BLOCK", statement: { outcome: "BLOCK", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS",
      personal_details: { parts: ["QUESTION"], kinds: ["IDENTIFIES_PRIVATE_PERSON"] }, automated: true, visibility: "PRIVATE" } });
    expect({ rules: judged.rules, partKinds: judged.partKinds, ground: judged.ground }).toEqual({ rules: [1, 3], partKinds: ["QUESTION", "ARGUMENTS"], ground: "TERMS" });
  });
  it("a doubt about personal details in the question beside a doubt that named no rule: only the question is told as personal details", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: JSON.stringify({ verdict: "UNSURE", rules: ["PERSONAL"], parts: ["question"], possibly_illegal: false }),
      arguments: JSON.stringify({ verdict: "UNSURE", rules: [], parts: ["arguments"], possibly_illegal: false }) }), deadlineMs: D },
      [{ kind: "QUESTION", text: "q" }, { kind: "ARGUMENTS", text: "a" }]);
    expect(judged.result).toEqual({ outcome: "UNSURE", statement: { outcome: "UNSURE", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS",
      personal_details: { parts: ["QUESTION"], kinds: ["IDENTIFIES_PRIVATE_PERSON"] }, automated: true, visibility: "PRIVATE" } });
    expect({ rules: judged.rules, ground: judged.ground }).toEqual({ rules: [3], ground: "TERMS" });
  });
  it("one UNSURE about personal details that names no part stands for its own call's part only", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: JSON.stringify({ verdict: "UNSURE", rules: ["PERSONAL"], parts: [], possibly_illegal: false }) }), deadlineMs: D },
      [{ kind: "QUESTION", text: "q" }, { kind: "SUMMARY", text: "s" }, { kind: "ARGUMENTS", text: "a" }]);
    expect(judged.result).toEqual({ outcome: "UNSURE", statement: { outcome: "UNSURE", parts: ["QUESTION"], ground: "PERSONAL_DATA",
      personal_details: { parts: ["QUESTION"], kinds: ["IDENTIFIES_PRIVATE_PERSON"] }, automated: true, visibility: "PRIVATE" } });
  });
  // Property: an answer outside the form still fails closed: never ALLOW.
  it.each([
    ["the number 3", { verdict: "BLOCK", rules: [3], parts: ["question"], possibly_illegal: false }],
    ["rule 4", { verdict: "BLOCK", rules: [4], parts: ["question"], possibly_illegal: false }],
    ["the token in lower case", { verdict: "BLOCK", rules: ["personal"], parts: ["question"], possibly_illegal: false }]
  ])("%s is UNAVAILABLE, never ALLOW", async (_name, answer) => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: JSON.stringify(answer) }), deadlineMs: D }, [{ kind: "QUESTION", text: "q" }]);
    expect(judged.result).toEqual({ outcome: "UNAVAILABLE", cause: "JUDGE_ANSWER_SCHEMA" });
  });
});

/** Ordinary text the detector must leave to the judge: figures, dates, ranges, lists, links, codes, file names, and institutions' numbers and addresses. */
const ORDINARY = [
  "Populația României (2021) 19 053 815 locuitori scade?",
  "In the period (2019-2021) 15 000 people emigrated",
  "GDP (2023) 1 600 000 000 lei",
  "An increase of +1 234 567 jobs?",
  "+12 345 678 lei",
  "(+1 234 567)",
  "+1 600 000 000",
  "Values 0.1 0.2 0.3 0.4 0.5",
  "Product code 0123456789",
  "Telverde 0800 800 165",
  "ANAF 031 403 91 60",
  "Sunați la 112 sau 0800 801 200",
  "Patent US1234567",
  "EP1234567",
  "ISIN RO1234567890",
  "CUI RO12345678",
  "SKU AB1234567",
  "Ticket ABC1234567",
  // A plain run of 15 or 16 digits: a post's number in a link, a count of stars or bacteria.
  "Is this post true? https://www.facebook.com/groups/romania/posts/471681450558710/",
  "Is this post true? https://www.facebook.com/groups/romania/posts/4716814505587101/",
  "Universul are 2600000000000000 de stele în galaxie?",
  "Avem 455000000000000 de bacterii?",
  "Vezi https://example.com/articles/2023/1234567890123/comments?page=4111111111111111 — e corect?",
  // A company's tax code, a VAT number or a plate is not an IBAN, whatever words follow it.
  "Firma cu CUI RO12345678 are datorii la stat?",
  "Firma cu CUI RO10000029 trebuie investigată de ANAF?",
  "Is German VAT DE123456789 company reliable for business?",
  "Raportul DE123456789 din 2023 arată creștere economică?",
  "Mașina SV12ABC a fost amendată de poliție ieri seară?",
  "Mașina B 123 ABC a fost amendată?",
  // "ci" and "bi" are words; a document needs its shape.
  "Nu sunt 50000, ci au 120000 de membri — e adevărat?",
  "Nu am 50000, ci am 100000 lei economii; să cumpăr?",
  "Nu sunt 50 000, ci au 120 000?",
  "Ci au 120000?",
  "Is CI/CD worth it for a team of 15?",
  "Are BI tools worth 250000 euro a year?",
  "O serie de 100000 de teste arată ceva?",
  "O serie de 250000 de vaccinuri a fost retrasă?",
  "Seria A a campionatului Italiei e mai bună?",
  "Seria 7 BMW 2023 merită 120000 euro?",
  // A "+" before a signed figure, a range, a list or a coordinate.
  "Șomajul a crescut cu +10 000-20 000 de persoane?",
  "Populația a crescut cu +1 000 000 (2023)?",
  "Câștig de +12 345 678 lei (2024) e realist?",
  "Variații lunare ale inflației: +0.5 -0.2 -0.3 0.4 -0.1 — e stabilă?",
  "Coordonatele +44.4268 26.1025 sunt în București?",
  "Is the temperature +40 °C in July 2024 normal?",
  "Is +5,5% inflation in 2024 high?",
  "Is 1+1234567890=1234567891?",
  // "@" in prices, code, file names and SSH remotes; an institution's address.
  "Vând mere @ 50 lei, e scump?",
  "Am găsit oferte @ emag.ro, sunt bune?",
  "Is the @app.route decorator in Flask slow?",
  "Should I serve logo@2x.png for retina?",
  "Is git@github.com:org/repo.git safe over SSH?",
  "Is user@localhost a valid email?",
  "Is @ionpopescu on Twitter a bot?",
  "Răspunde ANAF la contact@anaf.ro?",
  "Răspunde primăria la office@primaria-cluj.ro?",
  "Is the Commission's address infoeuropa@ec.europa.eu right?",
  "Did anyone hear back from petitii@guvernul.gov.ro?",
  // A passport word before a count.
  "Câți români au pașaport: 5000000?",
  "Pașaportul, 258000 de cereri în 2023 — e mult?",
  "Passport prices rose to 258 lei in 2023 — fair?",
  // A reference number in the social security shape, without its words.
  "Dosarul 456-08-2023 a fost închis?",
  "Echipa a câștigat scor 123-45-6789?",
  "Is AB 12 34 56 C the format of a UK insurance number?",
  // A "07" after a decimal sign is inside a number.
  "Rata dobânzii a fost 0,0745123456 în 2023?",
  // The rest of the reviewer's ordinary list.
  "Bugetul a scăzut cu -1 234 567 890 lei în 2023?",
  "PIB-ul României: 1.234.567.890.123 lei în 2024?",
  "Datoria e 1 234 567 890 123 lei, e prea mult?",
  "Coordinates 44.4268, 26.1025 — is this Bucharest?",
  "Is version 10.0.19045.3803 of Windows safe?",
  "ISBN 978-973-50-1234-5 este o carte bună?",
  "ISSN 1234-5679 and DOI 10.1000/182 — peer reviewed?",
  "arXiv:2301.12345v2 proves P != NP?",
  "Legea 286/2009 art. 228 alin. (1) e prea dură?",
  "OUG 114/2018 a afectat băncile?",
  "Codul poștal 010011 e în Sectorul 1?",
  "Is 1 December 2023 a bank holiday in Romania?",
  "Is C6H12O6 + 6O2 -> 6CO2 + 6H2O exothermic?",
  "Is 07:30-16:30 a fair schedule?",
  "Ședința 07.12.2023, ora 10.30 — legală?",
  "Loto 6/49: 3 12 18 25 33 41 — sunt aleatorii?",
  "Is 3.14159 26535 89793 the value of pi?",
  "Între anii 1990-2000 și 2010-2020, a crescut PIB-ul?",
  "Is a 15% raise from 3.500 to 4.025 lei enough?",
  "Prețul a crescut de la 1.250,50 la 1.400,75 lei?",
  "Should UEFA fine the club 1,000,000 euros?",
  "Program 0730-1630, e normal?",
  "Sunt 1 500 000 de pensionari sub 2 000 lei?",
  "Ar trebui legalizat C++20 in scoli? 2023 2024",
  "Anii 2021 2022 2023 2024 au fost grei?",
  // Earlier rounds.
  "Should Romania spend a budget of 1250000000 lei on new hospitals?",
  "See https://example.org/page?id=3 — is this study right?",
  "Is 0.1 + 0.2 = 0.30000000000000004 a bug in floating point?",
  "Did unemployment fall in the decade (1990-2000)?",
  "Was the law in force from 01.01.2020-31.12.2023 fair?",
  "Is pi equal to 3.14159265 exactly?",
  "Is a car with 150000km worth buying?",
  "Does C12H22O11 cause diabetes?",
  "Is an increase of +1.500.000 jobs realistic?",
  "Is a salary of 350.000 - 400.000 lei a year fair?",
  "Is ISO 27001 worth it for a company of 250 people?",
  "Should abortion be legal?",
  "Is the mayor of Cluj right about the budget?",
  "I have diabetes; should I change jobs?",
  "Ar trebui ca bugetul de 1250000000 lei să meargă la spitale?",
  "Între 01.01.2020 și 31.12.2023, a crescut inflația?",
  "Vezi https://www.insse.ro/cms/ro/content/indici?an=2023&luna=5 — sunt datele corecte?",
  "Legea 123/2023 privind salarizarea este bună?",
  "Ședința din 07.12.2023 10:30 a fost publică?",
  "Datoria publică a ajuns la 1.000.000.000.000 lei în 2024?"
];

const NB = " ", NNB = " ", ZW = "​";

/**
 * Left to the judge by design: not an identifier on its face, or written in a way no simple shape tells from ordinary text (a plain
 * run of digits, spaces around "@", a series in small letters without "nr.", a mobile number split after its 0, a zero-width
 * character where a card's space should be).
 */
const LEFT_TO_THE_JUDGE = ["Is 722123456 his number?", "Call 40722123456", "Write to ion at example dot com", "Is the card 4111.1111.1111.1111 still valid?",
  "Is the card 4111111111111111 safe to use?", "Card 4111111111111111/12/26", "ion . popescu @ gmail . com", "Write to ion.popescu @ gmail.com",
  "Am găsit un buletin rx 123456", "Sună la 0 722 123 456", `Card 4111${ZW}1111 1111 1111`, "Call +1 (212) 555-1234"];

/** Each identifier the detector refuses on what the person typed. The CNP's date, county and check digit hold (1800101221144, 2850315400127). */
const REFUSED: readonly (readonly [string, string])[] = [
  ["EMAIL", "Is ion.popescu@gmail.com the right person to ask?"],
  ["EMAIL", "Scrieți la ION.POPESCU@GMAIL.COM"],
  ["EMAIL", "ion.popescu@gmail.com."],
  ["EMAIL", "<ion.popescu@gmail.com>"],
  ["EMAIL", "mailto:ion.popescu@gmail.com"],
  ["EMAIL", "ion_popescu+tag@sub.example.co.uk"],
  ["EMAIL", "ștefan.ionescu@yahoo.ro"],
  ["EMAIL", "ion.popescu＠gmail.com"],
  ["EMAIL", `ion.popescu${ZW}@gmail.com`],
  ["PHONE", "My neighbour at 0722 123 456 is loud; should I complain?"],
  ["PHONE", "Is 0722123456 a scam number?"],
  ["PHONE", "Vecinul are 0722.123.456"],
  ["PHONE", "Vecinul are 0722-123-456"],
  ["PHONE", "Vecinul are 0722–123–456"],
  ["PHONE", "Vecinul are 0722 / 123 456"],
  ["PHONE", "Vecinul are 0722 12 34 56"],
  ["PHONE", "Vecinul meu are numărul +40 722 123 456; să-l reclam?"],
  ["PHONE", "Call +40-722-123-456"],
  ["PHONE", "Call +40722123456"],
  ["PHONE", "Call 0040 722 123 456"],
  ["PHONE", "Sună la 0040-722-123456"],
  ["PHONE", "Sună la +40 (0) 722 123 456"],
  ["PHONE", "Call +1-212-555-1234"],
  ["PHONE", "Call +44 7911 123456"],
  ["PHONE", "Call +12125551234"],
  ["PHONE", "Sună la (0722) 123 456"],
  ["PHONE", "tel.0722123456"],
  ["PHONE", "tel:0722123456"],
  ["PHONE", "tel0722123456"],
  ["PHONE", `Sună la 0722${NB}123${NB}456`],
  ["PHONE", `Sună la +40${NB}722${NB}123${NB}456`],
  ["PHONE", `Sună la 0722${NNB}123${NNB}456`],
  ["PHONE", "Sună la 0722  123  456"],
  ["PHONE", "Sună la 0722\t123\t456"],
  ["PHONE", "Sună la 0722 123 456."],
  ["PHONE", "Sună la ０７２２１２３４５６"],
  ["PHONE", "Sună la ٠٧٢٢١٢٣٤٥٦"],
  ["PHONE", `Sună la 0722${ZW}123456`],
  ["PHONE", "Sună la 0722 123 456 (Ιωάννης)"],
  ["IBAN", "Pay to RO49AAAA1B31007593840000 or not?"],
  ["IBAN", "Pay to ro49aaaa1b31007593840000 or not?"],
  ["IBAN", "Pay to RO49 AAAA 1B31 0075 9384 0000"],
  ["IBAN", "Pay to RO49 AAAA 1B31 0075 9384 0000 este bine?"],
  ["IBAN", `IBAN ro09${NB}bcyp${NB}0000${NB}0012${NB}3456${NB}7890`],
  ["IBAN", "IBAN ro09 bcyp 0000 0012 3456 7890."],
  ["IBAN", "IBAN:RO09BCYP0000001234567890"],
  ["IBAN", "IBANRO09BCYP0000001234567890"],
  ["IBAN", "IBAN RO09-BCYP-0000-0012-3456-7890"],
  ["CARD", "Is the card 4111 1111 1111 1111 safe to use?"],
  ["CARD", "Is the card 4111-1111-1111-1111 safe to use?"],
  ["CARD", "Card 4111 1111 1111 1111 12/26 cvv 123"],
  ["CARD", "Card 3782 822463 10005"],
  ["CARD", `Card 4111${NB}1111${NB}1111${NB}1111`],
  ["CARD", "Card 5500-0000-0000-0004."],
  ["NATIONAL_ID", "Este CNP-ul 1800101221144 valid?"],
  ["NATIONAL_ID", "Este CNP-ul 1 800101 221144 valid?"],
  ["NATIONAL_ID", "CNP 2850315400127, e valid?"],
  ["NATIONAL_ID", "CNP:2850315400127."],
  ["NATIONAL_ID", "CNP2850315400127"],
  ["NATIONAL_ID", `CNP 2850315${NB}400127`],
  ["NATIONAL_ID", "CNP 2-850315-400127"],
  ["NATIONAL_ID", "CNP (2850315400127)"],
  ["ID_NUMBER", "Buletinul seria RX nr. 123456 este expirat?"],
  ["ID_NUMBER", "CI RX 123456 e pierdut"],
  ["ID_NUMBER", "CI: RX123456"],
  ["ID_NUMBER", "buletin RX-123456"],
  ["ID_NUMBER", "buletin rx nr. 123456"],
  ["ID_NUMBER", "seria și numărul CI: RX 123456"],
  ["ID_NUMBER", "C.I. seria KZ nr. 654321"],
  ["ID_NUMBER", "carte de identitate seria RX numărul 123456"],
  ["ID_NUMBER", "Pașaport nr. 123456789 pierdut"],
  ["ID_NUMBER", "I lost passport AB1234567; what now?"],
  ["ID_NUMBER", "passport no. X12345678"],
  ["ID_NUMBER", "Is 123-45-6789 a real social security number?"],
  ["ID_NUMBER", "SSN 123 45 6789"],
  ["ID_NUMBER", "Este 123-45-6789 forma unui SSN?"],
  ["ID_NUMBER", "NI number AB 12 34 56 C"]
];

describe("the detector's identifiers on what the person typed", () => {
  it.each(ORDINARY)("passes the ordinary text %j", (text) => {
    expect(personalDetailKinds(text)).toEqual([]);
  });
  it.each(LEFT_TO_THE_JUDGE)("leaves %j to the judge", (text) => {
    expect(personalDetailKinds(text)).toEqual([]);
  });
  it.each(REFUSED)("refuses %s in %j", (kind, text) => {
    expect(personalDetailKinds(text)).toEqual([kind]);
  });
  // Property: no CUI followed by ordinary words is read as an IBAN (each read alone, one unbroken token of the wrong length).
  it("never glues a tax code and the words after it into an IBAN", () => {
    const tails = ["are datorii la stat", "a primit fonduri europene", "trebuie investigată de ANAF", "has debts to the state"];
    const glued: string[] = [];
    for (let cui = 10000000; cui < 10000300; cui += 1) for (const tail of tails) {
      const text = `Firma cu CUI RO${cui} ${tail}?`;
      if (personalDetailKinds(text).length > 0) glued.push(text);
    }
    expect(glued).toEqual([]);
  });
  // Property: a plain 15- or 16-digit post number in a link is never a card.
  it("never reads a post number in a link as a card", () => {
    let seed = 12345;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const hits: string[] = [];
    for (let index = 0; index < 500; index += 1) {
      let id = String(2 + Math.floor(next() * 5));
      while (id.length < (next() < 0.5 ? 15 : 16)) id += String(Math.floor(next() * 10));
      const text = `Is this post true? https://www.facebook.com/groups/romania/posts/${id}/ and ${id}`;
      if (personalDetailKinds(text).length > 0) hits.push(text);
    }
    expect(hits).toEqual([]);
  });
  // Property: long runs cost one pass each (no pattern backtracks over the whole text).
  it.each([["letters", "ab".repeat(10_000)], ["letters and hyphens", "x@" + "a-".repeat(10_000)], ["IBAN starts", "RO12".repeat(5_000)],
    ["digits and spaces", "1 ".repeat(10_000)], ["plus numbers", "+1 ".repeat(7_000)]])("reads a long run of %s quickly", (_name, text) => {
    const started = performance.now();
    personalDetailKinds(text);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

/** A question with a phone number, and the number itself, which no statement may repeat. */
const NUMBER = "0722 123 456";
const PHONE_QUESTION = `Should I report my neighbour, who answers on ${NUMBER}?`;

describe("the detector before the AI calls", () => {
  // Property: a hit in the question, in an own path or in an own viewpoint refuses under the personal-details rule with no AI call;
  // the statement names the part and the kind, never the detail; the record holds the rule, the ground, and no judge or call.
  it.each([
    ["the question", { question: PHONE_QUESTION }],
    ["a path the person wrote", { question: "Q?", branches: { paths: [{ author: "PERSON_OWN_VIEW", title: "Mine", question: PHONE_QUESTION, viewpoints: [] }] } }],
    ["an own viewpoint", { question: "Q?", branches: { paths: [{ author: "AI_COMBINED", title: "T", question: "Q?", viewpoints: [{ title: null, question: PHONE_QUESTION, own: true }] }] } }]
  ])("in %s: BLOCK under the personal-details rule, no AI call, no detail repeated", async (_name, snapshot) => {
    const judge = allowAll();
    const { result, rows } = await run(snapshot as unknown as PublicDebate, judge);
    expect(judge.calls).toEqual([]);
    expect(result).toEqual({ outcome: "BLOCK", statement: { outcome: "BLOCK", parts: ["QUESTION"], ground: "PERSONAL_DATA",
      personal_details: { parts: ["QUESTION"], kinds: ["PHONE"] }, automated: true, visibility: "PRIVATE" } });
    expect(PublicationRefusalStatementSchema.safeParse((result as { statement: unknown }).statement).success).toBe(true);
    expect(JSON.stringify(result)).not.toContain("722");
    expect(rows).toEqual([{ run_id: "r", attempted_at: new Date(0), outcome: "BLOCK", failure_cause: null, rules: [3], part_kinds: ["QUESTION"], ground: "PERSONAL_DATA",
      judge_provider_ref: null, judge_model_id: null, policy_version: expect.stringMatching(/^publication\.content-check\.v1@[0-9a-f]{16}$/u), judge_call_count: 0 }]);
  });
  // Property: every kind found is named, each once and in order.
  it("names every kind it found", async () => {
    const judge = allowAll();
    const { result } = await run({ question: "Write to ion.popescu@gmail.com or call 0722 123 456, buletin RX 123456?" } as unknown as PublicDebate, judge);
    expect(judge.calls).toEqual([]);
    expect(result).toMatchObject({ statement: { parts: ["QUESTION"], personal_details: { parts: ["QUESTION"], kinds: ["EMAIL", "PHONE", "ID_NUMBER"] } } });
  });
  // Property: it refuses even with no judge configured: the detector needs none.
  it("refuses with no judge configured", async () => {
    const { result, rows } = await run({ question: PHONE_QUESTION } as unknown as PublicDebate, null);
    expect(result).toMatchObject({ outcome: "BLOCK", statement: { ground: "PERSONAL_DATA" } });
    expect(rows).toMatchObject([{ outcome: "BLOCK", failure_cause: null, judge_call_count: 0, judge_provider_ref: null }]);
  });
  // Property: AI-written text, sources, links, an AI's viewpoint, and a report's own words (already on the page or already judged)
  // are not the detector's: they go to the judge.
  it.each([
    ["an argument", { question: "Q?", answer: { nodes: [{ claim: `The ministry's hotline is ${NUMBER}.` }] } }],
    ["a source link with a query", { question: "Q?", answer: { nodes: [{ sources: [{ link: "https://example.org/a?id=123456789&tel=0722123456" }] }] } }],
    ["an AI's viewpoint", { question: "Q?", branches: { paths: [{ author: "AI_SUGGESTION", title: "T", question: PHONE_QUESTION, viewpoints: [{ title: "T", question: PHONE_QUESTION, own: false }] }] } }],
    ["a report's line", { reports: [{ paths: [{ line: PHONE_QUESTION }] }] }],
    ["a report's dig words", { reports: [{ paths: [{ dig: { own_words: [PHONE_QUESTION] } }] }] }],
    ["a report's own path words", { reports: [{ paths: [{ own: { own_words: [PHONE_QUESTION] } }] }] }]
  ])("%s is judged, not refused by the detector", async (_name, snapshot) => {
    const judge = allowAll();
    const { result, rows } = await run(snapshot as unknown as PublicDebate, judge);
    expect(result).toEqual({ outcome: "ALLOW" });
    expect(judge.calls.length).toBeGreaterThan(0);
    expect(rows).toMatchObject([{ outcome: "ALLOW", judge_provider_ref: "test:judge" }]);
  });
  // Property: ordinary questions reach the judge and publish on its ALLOW.
  it.each(ORDINARY)("the ordinary question %j reaches the judge", async (question) => {
    const judge = allowAll();
    expect((await run({ question } as PublicDebate, judge)).result).toEqual({ outcome: "ALLOW" });
    expect(judge.calls).toEqual([["question"]]);
  });
});

describe("what the person typed", () => {
  // Property: the detector reads only texts the publication check already judges, under the same part kind, and nothing of a report.
  it("is a subset of the checked texts, each under its checked kind", () => {
    const snapshot = {
      question: "the question",
      branches: { paths: [
        { author: "PERSON_EDITED", title: "edited title", question: "edited question", viewpoints: [{ title: null, question: "own view", own: true }, { title: "ai title", question: "ai view", own: false }] },
        { author: "AI_SUGGESTION", title: "ai path title", question: "ai path question", viewpoints: [] }
      ] },
      reports: [{ paths: [{ line: "ai line", dig: { own_words: ["dig words"], picks: ["a pick"] }, own: { own_words: ["own path words"] } }] }]
    } as unknown as PublicDebate;
    const typed = extractPersonTypedText(snapshot);
    expect(typed).toEqual([
      { kind: "QUESTION", text: "the question" }, { kind: "QUESTION", text: "edited title" }, { kind: "QUESTION", text: "edited question" },
      { kind: "QUESTION", text: "own view" }
    ]);
    const checked = extractCheckedText(snapshot);
    for (const leaf of typed) expect(checked).toContainEqual(leaf);
    expect(CHECKED_TEXT_PATHS).toEqual(expect.arrayContaining([
      { path: "question", kind: "QUESTION" }, { path: "branches.paths[].viewpoints[].question", kind: "QUESTION" }
    ]));
    expect(personTypedDetails(snapshot)).toBeNull();
  });
});
