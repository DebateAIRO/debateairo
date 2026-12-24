// tests/unit/assumed-purpose-answers.test.ts
// Intent first (plan 2026-12-21, Task 10): the answers a clarifying reply assumed, as purpose lines (`assumedPurposeAnswersOf`), for a
// person who answered none of its questions ("Just answer it"). The outcome question's own assumed answer comes first, with `result`
// and its brief when that brief is not null; then each answer the sentence assumes, in its order, once per question. Every answer is
// marked `assumed`, never `cares`. A harm reply whose outcome question kept no assumed answer gives no outcome answer. Data is made up.
import { describe, expect, it } from "vitest";
import {
  PurposeLinesSchema, WEB_CONTRACT_LIMITS, assumedPurposeAnswersOf, purposeLinesAskForResult, purposeLinesHarm, resultBriefOf,
  type AskClarifyResponse, type ClarifyRestatementPart
} from "@debateai/contract";
import { assumedAnswersOf, readParts } from "../../apps/ui/lib/v4/readRestatement.js";
import { EMPTY_GOAL } from "../../apps/ui/lib/v4/types.js";

const WHERE = { text: "Which town?", answers: ["Harbour Town", "Bay Town"] };
const PURPOSE = { text: "What do you want the answer for?", answers: ["To vote on it", "To write to the council"] };
const CARES = { text: "What do you care about most?", answers: ["Keeping bills low", "Jobs in the town"] };
const OUTCOME = { text: "What should the answer give you?", answers: ["A complete plan", "A judgement with its reasons"],
  sentences: ["What I want to get is: a complete plan.", "What I want to get is: a judgement with its reasons."],
  briefs: ["The plan names every step, in order.", null] };
const WHERE_PHRASES = ["Harbour Town", "Bay Town"];
const PURPOSE_PHRASES = ["so that you can vote on it", "so that you can write to the council"];
const CARES_PHRASES = ["keeping bills low first", "jobs in the town first"];
const OUTCOME_PHRASES = ["and you want a complete plan", "and you want a judgement with its reasons"];

type AiReply = Extract<AskClarifyResponse, { source: "AI" }>;
const PARTS: ClarifyRestatementPart[] = [
  { text: "You want to know whether " }, { about: 0, phrases: WHERE_PHRASES, assumed: 1 },
  { text: " should build a second pier, " }, { about: "purpose", phrases: PURPOSE_PHRASES, assumed: 0 },
  { text: ", " }, { about: "outcome", phrases: OUTCOME_PHRASES, assumed: 0 },
  { text: ", " }, { about: "cares", phrases: CARES_PHRASES, assumed: 1 }, { text: "." }
];
/** A version 5 reply: Bay Town, voting, jobs and the plan assumed, the outcome question's place in the sentence too. */
const REPLY: AiReply = { source: "AI", questions: [WHERE], purpose: PURPOSE, cares: CARES, outcome: { ...OUTCOME, assumed: 1 },
  restatement: { parts: PARTS } };

const PLAN = { question: OUTCOME.text, answer: "A complete plan", assumed: true, result: true, brief: "The plan names every step, in order." };
const BAY = { question: WHERE.text, answer: "Bay Town", assumed: true };
const VOTE = { question: PURPOSE.text, answer: "To vote on it", assumed: true };
const JOBS = { question: CARES.text, answer: "Jobs in the town", assumed: true };

describe("assumedPurposeAnswersOf: the answers a reply assumed", () => {
  it("the outcome question's assumed answer first, with its marks, then the sentence's assumptions in its order, once each", () => {
    expect(assumedPurposeAnswersOf(REPLY)).toEqual([PLAN, BAY, VOTE, JOBS]);
    const lines = PurposeLinesSchema.parse({ answers: assumedPurposeAnswersOf(REPLY) });
    expect(purposeLinesAskForResult(lines)).toBe(true);
    expect(resultBriefOf(lines)).toBe("The plan names every step, in order.");
    // An assumption is never a stated goal, the care question's included.
    expect(lines.answers!.some((answer) => "cares" in answer)).toBe(false);
  });

  it("an assumed judgement (a null brief) carries no result and no brief", () => {
    const { restatement: _sentence, ...withoutSentence } = REPLY;
    const judged: AiReply = { ...withoutSentence, outcome: { ...OUTCOME, assumed: 2 } };
    expect(assumedPurposeAnswersOf(judged)).toEqual([{ question: OUTCOME.text, answer: "A judgement with its reasons", assumed: true }]);
    expect(purposeLinesAskForResult(PurposeLinesSchema.parse({ answers: assumedPurposeAnswersOf(judged) }))).toBe(false);
  });

  it("harm, and the outcome question kept no assumed answer (every answer asks for a thing): no outcome answer, the others stand", () => {
    const outcome = { ...OUTCOME, briefs: ["The plan names every step, in order.", "The judgement names its three main reasons."] };
    const harmed: AiReply = { source: "AI", questions: [WHERE], purpose: PURPOSE, outcome, harm: true,
      restatement: { parts: [{ text: "Whether " }, { about: 0, phrases: WHERE_PHRASES, assumed: 0 }, { text: " should build it." }] } };
    const answers = assumedPurposeAnswersOf(harmed);
    expect(answers).toEqual([{ question: WHERE.text, answer: "Harbour Town", assumed: true }]);
    expect(answers.some((answer) => answer.question === OUTCOME.text)).toBe(false);
    expect(purposeLinesHarm(PurposeLinesSchema.parse({ answers, harm: true }))).toBe(true);
    // Without a sentence either, nothing is assumed, and the harm mark has no lines to ride: the schema refuses it alone.
    const { restatement: _harmedSentence, ...harmedAlone } = harmed;
    expect(assumedPurposeAnswersOf(harmedAlone)).toEqual([]);
    expect(PurposeLinesSchema.safeParse({ harm: true }).success).toBe(false);
  });

  it("no reply, a reply without a sentence or an assumed outcome answer: none", () => {
    expect(assumedPurposeAnswersOf({ source: "NONE" })).toEqual([]);
    expect(assumedPurposeAnswersOf({ source: "AI", questions: [WHERE], purpose: PURPOSE })).toEqual([]);
    expect(assumedPurposeAnswersOf({ source: "AI", questions: [], outcome: OUTCOME })).toEqual([]);
  });

  it("each text is one line within a purpose line's length, and the answers within the room for answers", () => {
    const long = `A plan   with\nevery step ${"x".repeat(600)}`;
    const answers = assumedPurposeAnswersOf({ ...REPLY, outcome: { ...OUTCOME, briefs: [long, null], assumed: 1 } });
    expect(answers[0]!.brief).toBe(`A plan with every step ${"x".repeat(600)}`.slice(0, WEB_CONTRACT_LIMITS.purposeLineMaxChars));
    expect(PurposeLinesSchema.safeParse({ answers }).success).toBe(true);
    expect(answers.length).toBeLessThanOrEqual(WEB_CONTRACT_LIMITS.clarifyAnswersGivenMax);
  });

  it("for a sentence without the outcome question, the same answers the page sends for a person who changes nothing", () => {
    const { outcome: _outcome, ...withoutOutcome } = REPLY;
    const v4: AiReply = { ...withoutOutcome, restatement: { parts: PARTS.filter((part) => !("about" in part) || part.about !== "outcome") } };
    expect(assumedPurposeAnswersOf(v4)).toEqual([BAY, VOTE, JOBS]);
    expect(assumedPurposeAnswersOf(v4)).toEqual(assumedAnswersOf(readParts(v4, EMPTY_GOAL)));
  });
});
