// Rule 3 of the publication check (personal details of a private person), and the detector that refuses under it, before any
// AI call, what the person typed. The judge is a stub: no real AI judges anything here.
import { describe, expect, it } from "vitest";
import { PublicationRefusalStatementSchema, type PublicDebate } from "../../packages/contract/src/index.js";
import type { PublicationCheckRecord, PublicationJudgePort } from "../../apps/api/src/publication-check/check.js";
import { createPublicationContentCheck, judgeParts } from "../../apps/api/src/publication-check/check.js";
import { CHECKED_TEXT_PATHS, extractCheckedText } from "../../apps/api/src/publication-check/material.js";
import { extractPersonTypedText, personalDetailKinds, personTypedDetails } from "../../apps/api/src/publication-check/personal-details.js";
import { publicationCheckContract, PUBLICATION_CHECK_RULE_3 } from "../../apps/api/src/publication-check/policy.js";
import { PUBLIC_CONTRIBUTION_CHECK_INSTRUCTION } from "../../packages/judgement/src/public-contribution-prompt.js";
import { createPartJudgeStub } from "../support/hs-s02-judge-stub.js";

const D = 60_000;
const allowAll = () => createPartJudgeStub({});

async function run(snapshot: PublicDebate, judge: PublicationJudgePort | null = allowAll()) {
  const rows: PublicationCheckRecord[] = [];
  const check = createPublicationContentCheck({ judge: () => judge, clock: () => new Date(0), deadlineMs: D, recorder: { async record(row) { rows.push(row); } } });
  return { result: await check.check({ runId: "r", snapshot }), rows };
}

describe("rule 3 in the prompt", () => {
  const instruction = publicationCheckContract().instruction;
  // Property: rule 3 is the contribution check's PERSONAL reason, the same words, so a dig and a publication are judged alike.
  it("is the contribution check's PERSONAL reason, word for word", () => {
    const personal = /PERSONAL: the text gives (personal details of a private person: [^.]+)\./u.exec(PUBLIC_CONTRIBUTION_CHECK_INSTRUCTION)![1]!;
    expect(PUBLICATION_CHECK_RULE_3).toBe(`3. Never publish ${personal}.`);
    expect(instruction).toContain(PUBLICATION_CHECK_RULE_3);
  });
  // Property: the owner's limits are said to the judge: a topic passes, a public figure acting in public passes, a person's own
  // words that identify nobody pass, and doubt is UNSURE (which refuses).
  it.each([
    ["a topic always passes", "a topic such as a religion, an illness, a political party or a law always passes rule 3"],
    ["a public figure acting in public passes", "A public figure acting in public may be named and discussed"],
    ["what a person says about themselves, unidentified, passes", "What a person says about themselves passes rule 3 when nothing in the text identifies them"],
    ["only identifying details are refused", "Answer BLOCK under rule 3 only when the text gives details that could locate or identify a private person"],
    ["rule 3 is among the rules a BLOCK answers", "Answer BLOCK when any part itself does what rule 1, rule 2 or rule 3 forbids"],
    ["doubt is UNSURE", "Answer UNSURE when you cannot decide between ALLOW and BLOCK"]
  ])("%s", (_name, sentence) => {
    expect(instruction).toContain(sentence);
  });
  // Property: the content rule every prompt carries is not where rule 3 lives (its text is folded into every sealed hash).
  it("is not part of the content rule", async () => {
    const { CONTENT_RULE_TEXT } = await import("../../packages/providers/src/content-rule.js");
    expect(CONTENT_RULE_TEXT).not.toContain("personal details");
  });
});

describe("a judge's BLOCK under rule 3", () => {
  const BLOCK_3 = JSON.stringify({ verdict: "BLOCK", rules: [3], parts: ["question"], possibly_illegal: false });
  // Property: a BLOCK naming rule 3 alone is a refusal for personal details, named as such and never by the detail.
  it("is the personal-data ground, naming the part and 'details that could identify a private person'", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: BLOCK_3 }), deadlineMs: D },
      [{ kind: "QUESTION", text: "My neighbour Ion Popescu from Strada Lalelelor 4 beats his wife; should I call the police?" }, { kind: "SUMMARY", text: "s" }]);
    expect(judged.result).toEqual({ outcome: "BLOCK", statement: { outcome: "BLOCK", parts: ["QUESTION"], ground: "PERSONAL_DATA",
      personal_details: ["IDENTIFIES_PRIVATE_PERSON"], automated: true, visibility: "PRIVATE" } });
    expect({ rules: judged.rules, ground: judged.ground }).toEqual({ rules: [3], ground: "PERSONAL_DATA" });
    expect(JSON.stringify(judged.result)).not.toContain("Popescu");
  });
  // Property: when rule 1 or 2 is broken too, the content rule's ground is the one told, and the record keeps both rules.
  it("beside a BLOCK under rule 1 keeps the content rule's ground, with both rules recorded", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: BLOCK_3,
      arguments: JSON.stringify({ verdict: "BLOCK", rules: [1], parts: ["arguments"], possibly_illegal: true }) }), deadlineMs: D },
      [{ kind: "QUESTION", text: "q" }, { kind: "ARGUMENTS", text: "a" }]);
    expect(judged.result).toEqual({ outcome: "BLOCK", statement: { outcome: "BLOCK", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS_AND_POSSIBLY_ILLEGAL", automated: true, visibility: "PRIVATE" } });
    expect(judged.rules).toEqual([1, 3]);
  });
  // Property: UNSURE still refuses on the Terms ground, as before.
  it("UNSURE stays the Terms ground", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: JSON.stringify({ verdict: "UNSURE", rules: [], parts: ["question"], possibly_illegal: false }) }), deadlineMs: D },
      [{ kind: "QUESTION", text: "q" }]);
    expect(judged.result).toEqual({ outcome: "UNSURE", statement: { outcome: "UNSURE", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" } });
  });
  // Property: an answer outside the form still fails closed: never ALLOW.
  it.each([
    ["rule 4", { verdict: "BLOCK", rules: [4], parts: ["question"], possibly_illegal: false }],
    ["rule 3 possibly illegal", { verdict: "BLOCK", rules: [3], parts: ["question"], possibly_illegal: true }],
    ["UNSURE naming rule 3", { verdict: "UNSURE", rules: [3], parts: ["question"], possibly_illegal: false }]
  ])("%s is UNAVAILABLE, never ALLOW", async (_name, answer) => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: JSON.stringify(answer) }), deadlineMs: D }, [{ kind: "QUESTION", text: "q" }]);
    expect(judged.result).toEqual({ outcome: "UNAVAILABLE", cause: "JUDGE_ANSWER_SCHEMA" });
  });
});

/** Ordinary questions about money, statistics and web pages: the detector must let every one through to the judge. */
const ORDINARY = [
  "Should Romania spend a budget of 1250000000 lei on new hospitals?",
  "Did GDP grow from 1 250 000 000 to 1 600 000 000 between 2019-2023?",
  "See https://example.org/page?id=3 — is this study right?",
  "Is 0.1 + 0.2 = 0.30000000000000004 a bug in floating point?",
  "Did unemployment fall in the decade (1990-2000)?",
  "Was the law in force from 01.01.2020-31.12.2023 fair?",
  "Is pi equal to 3.14159265 exactly?",
  "Is a car with 150000km worth buying?",
  "Does C12H22O11 cause diabetes?",
  "Is an increase of +1.500.000 jobs realistic?",
  "Is a probability of 0.000000001 negligible?",
  "Is a salary of 350.000 - 400.000 lei a year fair?",
  "Is ISO 27001 worth it for a company of 250 people?",
  "Should the EU fund 2.000.000.000 EUR for the 2021-2027 period?",
  "Should abortion be legal?",
  "Is the mayor of Cluj right about the budget?",
  "I have diabetes; should I change jobs?",
  "Ar trebui ca bugetul de 1250000000 lei să meargă la spitale?",
  "Este corect un salariu de 350.000-400.000 lei pe an?",
  "Între 01.01.2020 și 31.12.2023, a crescut inflația?",
  "Vezi https://www.insse.ro/cms/ro/content/indici?an=2023&luna=5 — sunt datele corecte?",
  "Populația României de 19.053.815 locuitori scade?",
  "Legea 123/2023 privind salarizarea este bună?",
  "O creștere de +1.500.000 de locuri de muncă e realistă?",
  "Bugetul de (1.500.000 lei) al primăriei este prea mare?",
  "Datoria publică a ajuns la 1.000.000.000.000 lei în 2024?"
];

/** Each kind the detector refuses on what the person typed. The CNP's check digit holds (1800101221144). */
const REFUSED: readonly (readonly [string, string])[] = [
  ["EMAIL", "Is ion.popescu@gmail.com the right person to ask?"],
  ["PHONE", "My neighbour at 0722 123 456 is loud; should I complain?"],
  ["PHONE", "Vecinul meu are numărul +40 722 123 456; să-l reclam?"],
  ["PHONE", "Should I call (021) 123 4567 about it?"],
  ["PHONE", "Is 0722123456 a scam number?"],
  ["IBAN", "Pay to RO49AAAA1B31007593840000 or not?"],
  ["CARD", "Is the card 4111 1111 1111 1111 safe to use?"],
  ["NATIONAL_ID", "Este CNP-ul 1800101221144 valid?"],
  ["ID_NUMBER", "Buletinul RX 123456 este expirat?"],
  ["ID_NUMBER", "Is 123-45-6789 a real social security number?"],
  ["ID_NUMBER", "I lost passport AB1234567; what now?"]
];

describe("the detector's kinds on what the person typed", () => {
  it.each(ORDINARY)("passes the ordinary question %j", (text) => {
    expect(personalDetailKinds(text)).toEqual([]);
  });
  it.each(REFUSED)("refuses %s in %j", (kind, text) => {
    expect(personalDetailKinds(text)).toEqual([kind]);
  });
});

/** A question with a phone number, and the number itself, which no statement may repeat. */
const NUMBER = "0722 123 456";
const PHONE_QUESTION = `Should I report my neighbour, who answers on ${NUMBER}?`;

describe("the detector before the AI calls", () => {
  // Property: a hit in the question, in an own path, or in own words inside a report refuses under rule 3 with no AI call; the
  // statement names the part and the kind, never the detail; the record holds rule 3, the ground, and no judge or call.
  it.each([
    ["the question", { question: PHONE_QUESTION }, "QUESTION"],
    ["a path the person wrote", { question: "Q?", branches: { paths: [{ author: "PERSON_OWN_VIEW", title: "Mine", question: PHONE_QUESTION, viewpoints: [] }] } }, "QUESTION"],
    ["an own viewpoint", { question: "Q?", branches: { paths: [{ author: "AI_COMBINED", title: "T", question: "Q?", viewpoints: [{ title: null, question: PHONE_QUESTION, own: true }] }] } }, "QUESTION"],
    ["own words inside a report's dig", { reports: [{ paths: [{ dig: { own_words: [PHONE_QUESTION] } }] }] }, "ARGUMENTS"],
    ["own words inside a report's own path", { reports: [{ paths: [{ own: { own_words: [PHONE_QUESTION] } }] }] }, "ARGUMENTS"]
  ])("in %s: BLOCK under rule 3, no AI call, no detail repeated", async (_name, snapshot, part) => {
    const judge = allowAll();
    const { result, rows } = await run(snapshot as unknown as PublicDebate, judge);
    expect(judge.calls).toEqual([]);
    expect(result).toEqual({ outcome: "BLOCK", statement: { outcome: "BLOCK", parts: [part], ground: "PERSONAL_DATA", personal_details: ["PHONE"], automated: true, visibility: "PRIVATE" } });
    expect(PublicationRefusalStatementSchema.safeParse((result as { statement: unknown }).statement).success).toBe(true);
    expect(JSON.stringify(result)).not.toContain("722");
    expect(rows).toEqual([{ run_id: "r", attempted_at: new Date(0), outcome: "BLOCK", failure_cause: null, rules: [3], part_kinds: [part], ground: "PERSONAL_DATA",
      judge_provider_ref: null, judge_model_id: null, policy_version: expect.stringMatching(/^publication\.content-check\.v1@[0-9a-f]{16}$/u), judge_call_count: 0 }]);
  });
  // Property: every refused kind found in several parts is named, each once and in order.
  it("names every kind and every part it found", async () => {
    const judge = allowAll();
    const { result } = await run({ question: "Write to ion.popescu@gmail.com or call 0722 123 456?",
      reports: [{ paths: [{ dig: { own_words: ["Buletinul RX 123456"] } }] }] } as unknown as PublicDebate, judge);
    expect(judge.calls).toEqual([]);
    expect(result).toMatchObject({ statement: { parts: ["QUESTION", "ARGUMENTS"], personal_details: ["EMAIL", "PHONE", "ID_NUMBER"] } });
  });
  // Property: it refuses even with no judge configured: the detector needs none.
  it("refuses with no judge configured", async () => {
    const { result, rows } = await run({ question: PHONE_QUESTION } as unknown as PublicDebate, null);
    expect(result).toMatchObject({ outcome: "BLOCK", statement: { ground: "PERSONAL_DATA" } });
    expect(rows).toMatchObject([{ outcome: "BLOCK", failure_cause: null, judge_call_count: 0, judge_provider_ref: null }]);
  });
  // Property: AI-written text, sources, links and an AI's viewpoint are not the detector's: they go to the judge.
  it.each([
    ["an argument", { question: "Q?", answer: { nodes: [{ claim: `The ministry's hotline is ${NUMBER}.` }] } }],
    ["a source link with a query", { question: "Q?", answer: { nodes: [{ sources: [{ link: "https://example.org/a?id=123456789&ref=AB1234567" }] }] } }],
    ["an AI's viewpoint", { question: "Q?", branches: { paths: [{ author: "AI_SUGGESTION", title: "T", question: PHONE_QUESTION, viewpoints: [{ title: "T", question: PHONE_QUESTION, own: false }] }] } }],
    ["a report's AI line", { reports: [{ paths: [{ line: PHONE_QUESTION }] }] }]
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
  // Property: the detector reads only texts the publication check already judges, under the same part kind.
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
      { kind: "QUESTION", text: "own view" }, { kind: "ARGUMENTS", text: "dig words" }, { kind: "ARGUMENTS", text: "own path words" }
    ]);
    const checked = extractCheckedText(snapshot);
    for (const leaf of typed) expect(checked).toContainEqual(leaf);
    expect(CHECKED_TEXT_PATHS).toEqual(expect.arrayContaining([
      { path: "question", kind: "QUESTION" }, { path: "branches.paths[].viewpoints[].question", kind: "QUESTION" },
      { path: "reports[].paths[].dig.own_words[]", kind: "ARGUMENTS" }, { path: "reports[].paths[].own.own_words[]", kind: "ARGUMENTS" }
    ]));
    expect(personTypedDetails(snapshot)).toBeNull();
  });
});
