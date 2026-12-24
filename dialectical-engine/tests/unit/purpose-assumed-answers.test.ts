// tests/unit/purpose-assumed-answers.test.ts
// Design Document v2 (16b; owner answer of 17 Nov 2026: "apply them"): an assumption the person left unchanged on step 2 binds the
// investigation. The page sends it at Start as an answer marked `assumed`; the question's own words never say it, so the server
// reads it as a line of its own, where the person's answers count as said. An assumed answer is never a stated goal. Every text
// is made up.
import { describe, expect, it } from "vitest";
import {
  PurposeAnswerSchema, PurposeLinesSchema, StartMergeRequestSchema, WEB_CONTRACT_LIMITS, purposeLinesMaterial, purposeLinesUnsaid,
  questionWithPurposeLines, type PurposeAnswer, type PurposeLines
} from "@debateai/contract";
import { startQuestionCheckText } from "../../apps/api/src/start-paths-at-ask.js";
import { pathsGoalStated } from "../../apps/runner/src/paths-main-answer.js";
import { assumedAnswersOf, outcomeAssumedAnswerOf, readParts, withAssumedAnswers, type ReadPart } from "../../apps/ui/lib/v4/readRestatement.js";
import { EMPTY_GOAL } from "../../apps/ui/lib/v4/types.js";

const Q = "Should the town keep its old power plant open?";
const NORTH: PurposeAnswer = { question: "Which region?", answer: "The north" };
const SOON: PurposeAnswer = { question: "Which years?", answer: "Soon", assumed: true };
const BILLS: PurposeAnswer = { question: "What do you care about most?", answer: "Keeping bills low", assumed: true };
/** The question as the page sends it with the person's one answer written into it. */
const LINE = `${Q}\n\nI mean the north of the country.`;
const LINES: PurposeLines = { answers: [NORTH, SOON, BILLS] };

describe("the contract: an answer marked as assumed", () => {
  it("parses with the mark, and without it as before", () => {
    expect(PurposeAnswerSchema.parse(SOON)).toEqual(SOON);
    expect(PurposeAnswerSchema.parse(NORTH)).toEqual(NORTH);
    expect(PurposeLinesSchema.parse(LINES)).toEqual(LINES);
    expect(PurposeLinesSchema.parse({ answers: [{ question: "What do you care about most?", answer: "Keeping bills low", cares: true }] }))
      .toEqual({ answers: [{ question: "What do you care about most?", answer: "Keeping bills low", cares: true }] });
  });

  it("the mark is `true` or absent, and an assumed answer is never a stated goal", () => {
    expect(PurposeAnswerSchema.safeParse({ ...NORTH, assumed: false }).success).toBe(false);
    const both = PurposeAnswerSchema.safeParse({ ...BILLS, cares: true });
    expect(both.success).toBe(false);
    expect(both.success ? [] : both.error.issues.map((issue) => issue.message)).toEqual(["an assumed answer is not a stated goal"]);
    expect(PurposeAnswerSchema.safeParse({ ...NORTH, guessed: true }).success).toBe(false);
  });

  it("the room for answers is the same: as many as the page can ask questions", () => {
    // Intent first (Task 1): the room grew by one, for the outcome question's answer (clarifyAnswersGivenMax = clarifyQuestionsMax + 3).
    const many = Array.from({ length: WEB_CONTRACT_LIMITS.clarifyAnswersGivenMax + 1 }, (_, at) => ({ question: `Q${at}?`, answer: "A", assumed: true as const }));
    expect(PurposeLinesSchema.safeParse({ answers: many.slice(0, -1) }).success).toBe(true);
    expect(PurposeLinesSchema.safeParse({ answers: many }).success).toBe(false);
  });

  it("the merge's answers take the mark too (the same answer shape)", () => {
    expect(StartMergeRequestSchema.shape.clarify.safeParse({ answers: [NORTH, SOON] }).success).toBe(true);
  });
});

describe("the server's reading: the person's answers count as said, an assumed answer is a line of its own", () => {
  it("with `answersSaid`, only the assumed answers are read beside the question, in their order", () => {
    expect(purposeLinesUnsaid(LINE, LINES, { answersSaid: true })).toEqual(["Which years? Soon.", "What do you care about most? Keeping bills low."]);
    expect(questionWithPurposeLines(LINE, LINES, { answersSaid: true }))
      .toBe(`${LINE}\n\nWhich years? Soon.\nWhat do you care about most? Keeping bills low.`);
  });

  it("lines with no assumed answer read exactly as before", () => {
    expect(purposeLinesUnsaid(LINE, { answers: [NORTH] }, { answersSaid: true })).toEqual([]);
    expect(questionWithPurposeLines(LINE, { answers: [NORTH], matters: "Jobs in the town" }, { answersSaid: true })).toBe(`${LINE}\n\nJobs in the town`);
    expect(purposeLinesUnsaid(Q, { answers: [NORTH] })).toEqual(["Which region? The north."]);
  });

  it("an assumed answer the question already says in its own words is not read twice", () => {
    expect(purposeLinesUnsaid(`${Q} Which years? Soon.`, { answers: [SOON] }, { answersSaid: true })).toEqual([]);
  });

  it("without `answersSaid` (an older page, a report's material) every answer the question does not say is read, the assumed among them", () => {
    expect(purposeLinesUnsaid(LINE, LINES)).toEqual(["Which region? The north.", "Which years? Soon.", "What do you care about most? Keeping bills low."]);
    expect(purposeLinesMaterial(LINE, { answers: [SOON] })).toEqual({ place: null, time: null, purpose: "Which years? Soon." });
  });

  it("Start's one question check reads the assumed answers: alone on an unchanged question, after the whole line on a changed one", () => {
    const input = { questionLine: Q, ownWords: [] as string[], startCheckVerified: true };
    expect(startQuestionCheckText({ ...input, purposeLines: { answers: [SOON] }, questionEdited: false })).toBe("Which years? Soon.");
    // A given answer whose own words the line does not hold is read beside them (the page writes the AI's sentence for it, not its words).
    expect(startQuestionCheckText({ ...input, questionLine: LINE, purposeLines: LINES, questionEdited: true }))
      .toBe(`${LINE}\n\nWhich region? The north.\nWhich years? Soon.\nWhat do you care about most? Keeping bills low.`);
    expect(startQuestionCheckText({ ...input, purposeLines: { answers: [NORTH] }, questionEdited: false })).toBe("Which region? The north.");
  });

  it("an assumed care is not a goal the person stated", () => {
    expect(pathsGoalStated({ answers: [BILLS] })).toBe(false);
    expect(pathsGoalStated({ answers: [{ question: "What do you care about most?", answer: "Keeping bills low", cares: true }] })).toBe(true);
  });
});

describe("the page: which assumptions Start sends", () => {
  const slot = (question: string, assumedAnswer: string, chosen: boolean): ReadPart =>
    ({ kind: "ANSWER", about: 0, question, assumedAnswer, words: assumedAnswer.toLowerCase(), chosen, typed: false });
  const PARTS: readonly ReadPart[] = [
    { kind: "TEXT", text: "You want to know about " }, slot("Which region?", "The south", true), { kind: "TEXT", text: ", " },
    slot("Which years?", "Soon", false), { kind: "TEXT", text: ", so that " }, slot("What do you care about most?", "Keeping bills low", false)
  ];

  it("one for each stretch still showing the AI's assumption, marked, in the sentence's order; none for a stretch the person chose", () => {
    expect(assumedAnswersOf(PARTS)).toEqual([SOON, BILLS]);
    expect(assumedAnswersOf([])).toEqual([]);
    expect(assumedAnswersOf(PARTS.map((part) => (part.kind === "ANSWER" ? { ...part, chosen: true } : part)))).toEqual([]);
  });

  it("cuts a long assumed answer to a line the contract takes, and never sends one question twice", () => {
    const long = "x".repeat(WEB_CONTRACT_LIMITS.purposeLineMaxChars + 40);
    const sent = assumedAnswersOf([slot("Which years?", long, false), slot("Which years?", "Later", false)]);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.answer).toHaveLength(WEB_CONTRACT_LIMITS.purposeLineMaxChars);
    expect(PurposeAnswerSchema.safeParse(sent[0]).success).toBe(true);
  });

  it("go after the person's own answers; lines with nothing to add come back as they were", () => {
    const own: PurposeLines = { answers: [NORTH], matters: "Jobs in the town" };
    expect(withAssumedAnswers(own, [SOON, BILLS])).toEqual({ answers: [NORTH, SOON, BILLS], matters: "Jobs in the town" });
    expect(withAssumedAnswers(undefined, [SOON])).toEqual({ answers: [SOON] });
    expect(withAssumedAnswers(own, [])).toBe(own);
    expect(withAssumedAnswers(undefined, [])).toBeUndefined();
    // A question the person answered is theirs, whatever the list of assumptions says.
    expect(withAssumedAnswers(own, [{ question: "Which region?", answer: "The south", assumed: true }])).toBe(own);
  });

  it("keep within the room given and within the contract's room for answers, the first in the sentence kept", () => {
    expect(withAssumedAnswers({ answers: [NORTH] }, [SOON, BILLS], 1)).toEqual({ answers: [NORTH, SOON] });
    expect(withAssumedAnswers({ answers: [NORTH] }, [SOON, BILLS], 0)).toEqual({ answers: [NORTH] });
    expect(withAssumedAnswers({ answers: [NORTH] }, [SOON, BILLS], -2)).toEqual({ answers: [NORTH] });
    // Intent first (Task 4): the contract's room is clarifyAnswersGivenMax (room for the outcome question's answer too).
    const full = Array.from({ length: WEB_CONTRACT_LIMITS.clarifyAnswersGivenMax - 1 }, (_, at) => ({ question: `Q${at}?`, answer: "A" }));
    const sent = withAssumedAnswers({ answers: full }, [SOON, BILLS])!;
    expect(sent.answers).toHaveLength(WEB_CONTRACT_LIMITS.clarifyAnswersGivenMax);
    expect(PurposeLinesSchema.safeParse(sent).success).toBe(true);
  });
});

/*
 * Intent first (plan 2026-12-21, Task 4): the outcome question's own assumed answer ("What should the answer give you?") binds
 * the run whenever the person leaves the question unanswered, whether or not the sentence that says the question back shows. It
 * goes marked `assumed`, with `result` and its brief when that brief is not null. Its stretch of the sentence reads like any other.
 */
describe("the page: the outcome question's assumed answer", () => {
  const OUTCOME = {
    text: "What should the answer give you?",
    answers: ["A complete recipe I can bake", "Which recipe is the best", "How to improve mine"],
    sentences: ["I want a complete recipe.", "I want to know the best recipe.", "I want to improve mine."],
    briefs: ["Every ingredient in grams, the schedule and the oven.", null, "Each change to the recipe, with its amount."],
    assumed: 1
  };
  const REPLY = { source: "AI" as const, outcome: OUTCOME, questions: [{ text: "Which contest?", answers: ["The town fair", "The national one"] }] };
  const RECIPE: PurposeAnswer = { question: OUTCOME.text, answer: "A complete recipe I can bake", assumed: true, result: true,
    brief: "Every ingredient in grams, the schedule and the oven." };

  it("unanswered: the assumed answer, marked `assumed` and `result`, with its brief; a contract answer", () => {
    expect(outcomeAssumedAnswerOf(REPLY, EMPTY_GOAL)).toEqual(RECIPE);
    expect(PurposeAnswerSchema.safeParse(RECIPE).success).toBe(true);
    // An empty "Other…" says nothing, so the assumption still holds.
    expect(outcomeAssumedAnswerOf(REPLY, { answers: [{ question: OUTCOME.text, answer: " ", other: true }], matters: "" })).toEqual(RECIPE);
  });

  it("an assumed answer whose brief is null goes with no `result`", () => {
    expect(outcomeAssumedAnswerOf({ ...REPLY, outcome: { ...OUTCOME, assumed: 2 } }, EMPTY_GOAL))
      .toEqual({ question: OUTCOME.text, answer: "Which recipe is the best", assumed: true });
  });

  it("none once the person answers, when the AI assumed none, with no outcome question, or with no AI", () => {
    expect(outcomeAssumedAnswerOf(REPLY, { answers: [{ question: OUTCOME.text, answer: "How to improve mine", other: false }], matters: "" })).toBeNull();
    expect(outcomeAssumedAnswerOf(REPLY, { answers: [{ question: OUTCOME.text, answer: "My own", other: true }], matters: "" })).toBeNull();
    const { assumed: _none, ...noAssumption } = OUTCOME;
    expect(outcomeAssumedAnswerOf({ ...REPLY, outcome: noAssumption }, EMPTY_GOAL)).toBeNull();
    expect(outcomeAssumedAnswerOf({ source: "AI", questions: REPLY.questions }, EMPTY_GOAL)).toBeNull();
    expect(outcomeAssumedAnswerOf({ source: "NONE" }, EMPTY_GOAL)).toBeNull();
    expect(outcomeAssumedAnswerOf(null, EMPTY_GOAL)).toBeNull();
  });

  it("the sentence's stretch for the outcome question reads it like any other question's", () => {
    const reply = { ...REPLY, restatement: { parts: [{ text: "You want " }, { about: "outcome" as const, assumed: 0, phrases: ["a recipe", "the best one", "a better one"] }] } };
    expect(readParts(reply, EMPTY_GOAL)).toEqual([
      { kind: "TEXT", text: "You want " },
      { kind: "ANSWER", about: "outcome", question: OUTCOME.text, assumedAnswer: "A complete recipe I can bake", words: "a recipe", chosen: false, typed: false }
    ]);
    expect(readParts(reply, { answers: [{ question: OUTCOME.text, answer: "How to improve mine", other: false }], matters: "" })[1])
      .toMatchObject({ about: "outcome", words: "a better one", chosen: true });
  });
});
