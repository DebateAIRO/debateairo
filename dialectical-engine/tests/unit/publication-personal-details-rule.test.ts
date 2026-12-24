// The publication check's personal-details rule (personal details of a private person): the prompt the judge receives, and how a
// refusal or a doubt under it is told and recorded. Only the judge refuses under it. The judge is a stub: no real AI judges anything here.
import { describe, expect, it } from "vitest";
import { buildFramedPrompt } from "../../packages/providers/src/prompt-frame.js";
import type { PublicDebate } from "../../packages/contract/src/index.js";
import { createPublicationContentCheck, judgeParts, type PublicationCheckRecord } from "../../apps/api/src/publication-check/check.js";
import { PERSONAL_DETAILS_RULE_TOKEN, publicationCheckContract, PUBLICATION_CHECK_PERSONAL_DETAILS_RULE } from "../../apps/api/src/publication-check/policy.js";
import { PUBLIC_CONTRIBUTION_CHECK_INSTRUCTION } from "../../packages/judgement/src/public-contribution-prompt.js";
import { createPartJudgeStub } from "../support/hs-s02-judge-stub.js";

const D = 60_000;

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
  it("a BLOCK under the personal-details rule alone: the personal-data ground and its part", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: BLOCK_P }), deadlineMs: D },
      [{ kind: "QUESTION", text: "My neighbour Ion Popescu from Strada Lalelelor 4 beats his wife; should I call the police?" }, { kind: "SUMMARY", text: "s" }]);
    expect(judged.result).toEqual({ outcome: "BLOCK", statement: { outcome: "BLOCK", parts: ["QUESTION"], ground: "PERSONAL_DATA",
      personal_details: { parts: ["QUESTION"] }, automated: true, visibility: "PRIVATE" }, refused: [{ kind: "QUESTION", refusedFor: ["PERSONAL"] }] });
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
      personal_details: { parts: ["QUESTION"] }, automated: true, visibility: "PRIVATE" }, refused: [{ kind: "QUESTION", refusedFor: ["PERSONAL"] }] });
    expect(judged.rules).toEqual([3]);
  });
  it("an UNSURE naming no rule keeps the Terms ground, as before", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: JSON.stringify({ verdict: "UNSURE", rules: [], parts: ["question"], possibly_illegal: false }) }), deadlineMs: D },
      [{ kind: "QUESTION", text: "q" }]);
    expect(judged.result).toEqual({ outcome: "UNSURE", statement: { outcome: "UNSURE", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" }, refused: [{ kind: "QUESTION", refusedFor: ["UNSURE"] }] });
  });
  // Property: when the question is refused for personal details and the arguments for hatred, the content rule's ground is told and
  // the statement still says the question carried personal details; the record keeps both rules.
  it("personal details in one part beside hatred in another: the hatred ground, and personal_details names the question", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: BLOCK_P,
      arguments: JSON.stringify({ verdict: "BLOCK", rules: [1], parts: ["arguments"], possibly_illegal: true }) }), deadlineMs: D },
      [{ kind: "QUESTION", text: "q" }, { kind: "ARGUMENTS", text: "a" }]);
    expect(judged.result).toEqual({ outcome: "BLOCK", statement: { outcome: "BLOCK", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS_AND_POSSIBLY_ILLEGAL",
      personal_details: { parts: ["QUESTION"] }, automated: true, visibility: "PRIVATE" }, refused: [{ kind: "QUESTION", refusedFor: ["PERSONAL"] }, { kind: "ARGUMENTS", refusedFor: ["CONTENT"] }] });
    expect(judged.rules).toEqual([1, 3]);
  });
  it("a doubt about personal details in the question beside hatred in the arguments is still named", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: JSON.stringify({ verdict: "UNSURE", rules: ["PERSONAL"], parts: ["question"], possibly_illegal: false }),
      arguments: JSON.stringify({ verdict: "BLOCK", rules: [1], parts: ["arguments"], possibly_illegal: false }) }), deadlineMs: D },
      [{ kind: "QUESTION", text: "q" }, { kind: "ARGUMENTS", text: "a" }]);
    expect(judged.result).toEqual({ outcome: "BLOCK", statement: { outcome: "BLOCK", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS",
      personal_details: { parts: ["QUESTION"] }, automated: true, visibility: "PRIVATE" }, refused: [{ kind: "QUESTION", refusedFor: ["PERSONAL"] }, { kind: "ARGUMENTS", refusedFor: ["CONTENT"] }] });
    expect({ rules: judged.rules, partKinds: judged.partKinds }).toEqual({ rules: [1, 3], partKinds: ["QUESTION", "ARGUMENTS"] });
  });
  // Property: when the calls disagree, every part refused or doubted is named, each for what it was refused or doubted for.
  it("the question refused for personal details and the arguments doubted under rule 1: both parts, the Terms ground, the question's personal details", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: BLOCK_P,
      arguments: JSON.stringify({ verdict: "UNSURE", rules: [1], parts: ["arguments"], possibly_illegal: false }) }), deadlineMs: D },
      [{ kind: "QUESTION", text: "q" }, { kind: "ARGUMENTS", text: "a" }]);
    expect(judged.result).toEqual({ outcome: "BLOCK", statement: { outcome: "BLOCK", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS",
      personal_details: { parts: ["QUESTION"] }, automated: true, visibility: "PRIVATE" }, refused: [{ kind: "QUESTION", refusedFor: ["PERSONAL"] }, { kind: "ARGUMENTS", refusedFor: ["CONTENT"] }] });
    expect({ rules: judged.rules, partKinds: judged.partKinds, ground: judged.ground }).toEqual({ rules: [1, 3], partKinds: ["QUESTION", "ARGUMENTS"], ground: "TERMS" });
  });
  it("a doubt about personal details in the question beside a doubt that named no rule: only the question is told as personal details", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: JSON.stringify({ verdict: "UNSURE", rules: ["PERSONAL"], parts: ["question"], possibly_illegal: false }),
      arguments: JSON.stringify({ verdict: "UNSURE", rules: [], parts: ["arguments"], possibly_illegal: false }) }), deadlineMs: D },
      [{ kind: "QUESTION", text: "q" }, { kind: "ARGUMENTS", text: "a" }]);
    expect(judged.result).toEqual({ outcome: "UNSURE", statement: { outcome: "UNSURE", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS",
      personal_details: { parts: ["QUESTION"] }, automated: true, visibility: "PRIVATE" }, refused: [{ kind: "QUESTION", refusedFor: ["PERSONAL"] }, { kind: "ARGUMENTS", refusedFor: ["UNSURE"] }] });
    expect({ rules: judged.rules, ground: judged.ground }).toEqual({ rules: [3], ground: "TERMS" });
  });
  it("one UNSURE about personal details that names no part stands for its own call's part only", async () => {
    const judged = await judgeParts({ judge: createPartJudgeStub({ question: JSON.stringify({ verdict: "UNSURE", rules: ["PERSONAL"], parts: [], possibly_illegal: false }) }), deadlineMs: D },
      [{ kind: "QUESTION", text: "q" }, { kind: "SUMMARY", text: "s" }, { kind: "ARGUMENTS", text: "a" }]);
    expect(judged.result).toEqual({ outcome: "UNSURE", statement: { outcome: "UNSURE", parts: ["QUESTION"], ground: "PERSONAL_DATA",
      personal_details: { parts: ["QUESTION"] }, automated: true, visibility: "PRIVATE" }, refused: [{ kind: "QUESTION", refusedFor: ["PERSONAL"] }] });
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

describe("only the judge refuses", () => {
  const PHONE_QUESTION = "Should I report my neighbour, who answers on 0722 123 456?";
  const run = async (judge: ReturnType<typeof createPartJudgeStub> | null) => {
    const rows: PublicationCheckRecord[] = [];
    const check = createPublicationContentCheck({ judge: () => judge, clock: () => new Date(0), deadlineMs: D, recorder: { async record(row) { rows.push(row); } } });
    return { result: await check.check({ runId: "r", snapshot: { question: PHONE_QUESTION } as PublicDebate }), rows };
  };
  // Property: a question with a phone number reaches the judge; its answer decides, and the record names the judge and its call.
  it("a question with a phone number is judged, and refused only by the judge's answer", async () => {
    const allowing = createPartJudgeStub({});
    expect((await run(allowing)).result).toEqual({ outcome: "ALLOW" });
    expect(allowing.calls).toEqual([["question"]]);
    const refusing = createPartJudgeStub({ question: JSON.stringify({ verdict: "BLOCK", rules: ["PERSONAL"], parts: ["question"], possibly_illegal: false }) });
    const { result, rows } = await run(refusing);
    expect(result).toEqual({ outcome: "BLOCK", statement: { outcome: "BLOCK", parts: ["QUESTION"], ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION"] }, automated: true, visibility: "PRIVATE" }, refused: [{ kind: "QUESTION", refusedFor: ["PERSONAL"] }] });
    expect(JSON.stringify(result)).not.toContain("722");
    expect(rows).toMatchObject([{ outcome: "BLOCK", rules: [3], part_kinds: ["QUESTION"], ground: "PERSONAL_DATA", judge_provider_ref: "test:judge", judge_call_count: 1 }]);
  });
  // Property: with no judge configured nothing is refused and nothing is published: the check is unavailable, as before.
  it("with no judge configured, the check is unavailable", async () => {
    const { result, rows } = await run(null);
    expect(result).toEqual({ outcome: "UNAVAILABLE", cause: "JUDGE_NOT_CONFIGURED" });
    expect(rows).toMatchObject([{ outcome: "UNAVAILABLE", failure_cause: "JUDGE_NOT_CONFIGURED", judge_call_count: 0 }]);
  });
});
