// tests/unit/clarify-outcome-contract.test.ts
// Intent first, part 1 (plan 2026-12-21-intent-first-part1-ask-first.md, Task 1): the shared shapes of the new "outcome" clarifying
// question ("What should the answer give you?"), the result mark an answer of it carries into the purpose lines (`result` and its
// one-sentence `brief`), the clarifying call's harm mark, and room for one more clarifying answer. Everything stored before still
// parses, and the text the AIs read is the same bytes for lines without the new members. Every text is made up.
import { describe, expect, it } from "vitest";
import {
  AskClarifyEarlierSchema, AskClarifyRequestSchema, AskClarifyResponseSchema, ClarifyOutcomeQuestionSchema, PurposeAnswerSchema,
  PurposeLinesSchema, StartMergeRequestSchema, WEB_CONTRACT_LIMITS, purposeLinesAskForResult, purposeLinesHarm, questionWithPurposeLines,
  resultBriefOf, type ClarifyOutcomeQuestion, type PurposeLines
} from "@debateai/contract";

const issuesOf = (schema: { safeParse: (value: unknown) => { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } } },
  value: unknown): readonly string[] => {
  const parsed = schema.safeParse(value);
  return parsed.success ? [] : parsed.error!.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
};

const OUTCOME = {
  text: "What should the answer give you?",
  answers: ["A recipe I can follow", "Which recipe is best", "A shopping list"],
  sentences: ["I want a recipe I can follow.", "I want to know which recipe is best.", "I want a shopping list."],
  briefs: ["A full panettone recipe: ingredients in grams, steps and timings for a home oven.", null, "Every ingredient with its amount."],
  assumed: 1
};
const WHERE = { text: "Which country?", answers: ["Romania", "Italy"], about_place: true as const };
const PURPOSE = { text: "What do you want the answer for?", answers: ["To bake at home", "To sell"] };
const CARES = { text: "What do you care about most?", answers: ["Taste", "Time"] };
const answerOf = (n: number) => ({ question: `Question ${n}?`, answer: `Answer ${n}` });

describe("the result mark on a purpose answer", () => {
  it("accepts an answer with `result` and its brief, and one with `result` alone", () => {
    const marked = { question: "What should the answer give you?", answer: "A recipe I can follow", result: true, brief: "A full recipe." };
    expect(PurposeAnswerSchema.parse(marked)).toEqual(marked);
    expect(issuesOf(PurposeAnswerSchema, { question: "What should it give?", answer: "A recipe", result: true })).toEqual([]);
  });

  it("refuses a brief without `result`", () => {
    expect(issuesOf(PurposeAnswerSchema, { question: "What should it give?", answer: "A recipe", brief: "A full recipe." }))
      .toEqual(["brief: a brief belongs to an answer that asks for a result"]);
  });

  it("refuses `result` on the care question's answer", () => {
    expect(issuesOf(PurposeAnswerSchema, { question: "What do you care about most?", answer: "Taste", cares: true, result: true }))
      .toEqual(["result: a stated goal is not a result"]);
  });

  it("refuses a result mark other than true, as `cares` and `assumed` are", () => {
    expect(PurposeAnswerSchema.safeParse({ question: "Q?", answer: "A", result: false }).success).toBe(false);
  });

  it("an assumed answer may carry the result mark (the outcome question's assumed answer)", () => {
    expect(issuesOf(PurposeAnswerSchema, { question: "Q?", answer: "A", assumed: true, result: true, brief: "A full recipe." })).toEqual([]);
  });
});

describe("room for one more clarifying answer", () => {
  it("the new room is one more than the old: clarifyQuestionsMax + 3", () => {
    expect(WEB_CONTRACT_LIMITS.clarifyAnswersGivenMax).toBe(WEB_CONTRACT_LIMITS.clarifyQuestionsMax + 3);
  });

  it("purpose lines hold clarifyQuestionsMax + 3 answers and refuse one more", () => {
    const most = WEB_CONTRACT_LIMITS.clarifyQuestionsMax + 3;
    const answers = Array.from({ length: most }, (_, at) => answerOf(at + 1));
    expect(issuesOf(PurposeLinesSchema, { answers })).toEqual([]);
    expect(PurposeLinesSchema.safeParse({ answers: [...answers, answerOf(most + 1)] }).success).toBe(false);
  });

  it("the merge request and an earlier reading have the same room", () => {
    const most = WEB_CONTRACT_LIMITS.clarifyQuestionsMax + 3;
    const answers = Array.from({ length: most }, (_, at) => answerOf(at + 1));
    const questions = Array.from({ length: most }, (_, at) => ({ text: `Question ${at + 1}?`, answers: ["Yes", "No"] }));
    expect(issuesOf(AskClarifyEarlierSchema, { questions, answers })).toEqual([]);
    expect(AskClarifyEarlierSchema.safeParse({ questions, answers: [...answers, answerOf(most + 1)] }).success).toBe(false);
    expect(AskClarifyEarlierSchema.safeParse({ questions: [...questions, questions[0]], answers }).success).toBe(false);
    const merge = (clarifyAnswers: unknown[]) => StartMergeRequestSchema.shape.clarify.safeParse({ answers: clarifyAnswers });
    expect(merge(answers).success).toBe(true);
    expect(merge([...answers, answerOf(most + 1)]).success).toBe(false);
  });
});

describe("the harm mark on purpose lines", () => {
  it("purpose lines carry `harm: true`, and only true", () => {
    const lines = { answers: [answerOf(1)], harm: true };
    expect(PurposeLinesSchema.parse(lines)).toEqual(lines);
    expect(PurposeLinesSchema.safeParse({ answers: [answerOf(1)], harm: false }).success).toBe(false);
  });

  it("purposeLinesHarm reads the mark; lines without it, and no lines, are not marked", () => {
    expect(purposeLinesHarm({ answers: [answerOf(1)], harm: true })).toBe(true);
    expect(purposeLinesHarm({ answers: [answerOf(1)] })).toBe(false);
    expect(purposeLinesHarm(null)).toBe(false);
    expect(purposeLinesHarm(undefined)).toBe(false);
  });

  it("lines stored before still parse as they were", () => {
    const stored = { answers: [answerOf(1), { ...answerOf(2), cares: true }, { ...answerOf(3), assumed: true }], matters: "Taste", angles: ["Cost"] };
    expect(PurposeLinesSchema.parse(stored)).toEqual(stored);
    expect(PurposeLinesSchema.parse({ place: "Bucharest", time: "2026" })).toEqual({ place: "Bucharest", time: "2026" });
  });
});

describe("the outcome question", () => {
  it("is a clarifying question with one brief (or null, a judgement) per answer and a 1-based assumed answer", () => {
    const parsed: ClarifyOutcomeQuestion = ClarifyOutcomeQuestionSchema.parse(OUTCOME);
    expect(parsed).toEqual(OUTCOME);
    const noAssumed = { text: OUTCOME.text, answers: OUTCOME.answers, briefs: OUTCOME.briefs };
    expect(ClarifyOutcomeQuestionSchema.parse(noAssumed)).toEqual(noAssumed);
  });

  it("refuses briefs of another length than the answers, and a missing briefs list", () => {
    expect(issuesOf(ClarifyOutcomeQuestionSchema, { ...OUTCOME, briefs: ["A full recipe.", null] }))
      .toEqual(["briefs: one brief per answer"]);
    const { briefs: _briefs, ...noBriefs } = OUTCOME;
    expect(ClarifyOutcomeQuestionSchema.safeParse(noBriefs).success).toBe(false);
  });

  it("refuses an assumed answer that is not one of the answers (1-based)", () => {
    expect(issuesOf(ClarifyOutcomeQuestionSchema, { ...OUTCOME, assumed: 3 })).toEqual([]);
    expect(issuesOf(ClarifyOutcomeQuestionSchema, { ...OUTCOME, assumed: 4 })).toEqual(["assumed: the assumed answer is one of the answers"]);
    expect(ClarifyOutcomeQuestionSchema.safeParse({ ...OUTCOME, assumed: 0 }).success).toBe(false);
  });

  it("keeps the clarifying question's own rules: one sentence per answer", () => {
    expect(issuesOf(ClarifyOutcomeQuestionSchema, { ...OUTCOME, sentences: ["I want a recipe.", "I want the best one."] })).toEqual(["sentences: one sentence per answer"]);
  });
});

describe("the clarifying reply with the outcome question", () => {
  it("accepts an AI reply with `outcome` and `harm: true`", () => {
    const reply = { source: "AI", questions: [WHERE], purpose: PURPOSE, cares: CARES, outcome: OUTCOME, harm: true };
    expect(AskClarifyResponseSchema.parse(reply)).toEqual(reply);
  });

  it("refuses an outcome whose briefs are not one per answer", () => {
    const reply = { source: "AI", questions: [WHERE], purpose: PURPOSE, outcome: { ...OUTCOME, briefs: [null, null] } };
    expect(issuesOf(AskClarifyResponseSchema, reply)).toEqual(["outcome.briefs: one brief per answer"]);
  });

  it("refuses a harm mark other than true, and the new members on a NONE reply", () => {
    expect(AskClarifyResponseSchema.safeParse({ source: "AI", questions: [WHERE], harm: false }).success).toBe(false);
    expect(AskClarifyResponseSchema.safeParse({ source: "NONE", outcome: OUTCOME }).success).toBe(false);
    expect(AskClarifyResponseSchema.safeParse({ source: "NONE", harm: true }).success).toBe(false);
  });

  it("a reply with the outcome question alone has a question", () => {
    expect(issuesOf(AskClarifyResponseSchema, { source: "AI", questions: [], outcome: OUTCOME })).toEqual([]);
    expect(issuesOf(AskClarifyResponseSchema, { source: "AI", questions: [], harm: true })).toEqual([": at least one question"]);
  });

  it("the restatement may stand for the outcome question's answer, and only when the reply has one", () => {
    const slot = { about: "outcome", phrases: ["a recipe you can follow", "which recipe is best", "a shopping list"], assumed: 0 };
    const parts = [{ text: "You want " }, slot, { text: "." }];
    expect(issuesOf(AskClarifyResponseSchema, { source: "AI", questions: [WHERE], outcome: OUTCOME, restatement: { parts } })).toEqual([]);
    expect(issuesOf(AskClarifyResponseSchema, { source: "AI", questions: [WHERE], restatement: { parts } }))
      .toEqual(["restatement.parts.1.about: a part names a question of this reply"]);
    expect(issuesOf(AskClarifyResponseSchema, { source: "AI", questions: [WHERE], outcome: OUTCOME,
      restatement: { parts: [{ ...slot, phrases: ["a recipe", "the best one"] }] } })).toEqual(["restatement.parts.0.phrases: one phrase per answer"]);
    expect(issuesOf(AskClarifyResponseSchema, { source: "AI", questions: [WHERE], outcome: OUTCOME, restatement: { parts: [slot, slot] } }))
      .toEqual(["restatement.parts.1.about: one part per question"]);
  });

  it("still accepts today's version 4 reply unchanged", () => {
    const v4 = { source: "AI", questions: [WHERE, { text: "Over what time?", answers: ["This year", "Ever"], sentences: ["This year.", "Ever."] }],
      purpose: PURPOSE, cares: CARES,
      restatement: { parts: [{ text: "You want a panettone for " }, { about: 0, phrases: ["Romania", "Italy"], assumed: 0 }, { text: "." }] } };
    expect(AskClarifyResponseSchema.parse(v4)).toEqual(v4);
    expect(AskClarifyResponseSchema.parse({ source: "NONE" })).toEqual({ source: "NONE" });
  });
});

describe("the clarify request asks for the outcome question", () => {
  it("accepts `with_outcome: true`, and only true; a request without it is as before", () => {
    expect(AskClarifyRequestSchema.parse({ question_line: "How do I bake panettone?", with_outcome: true }))
      .toEqual({ question_line: "How do I bake panettone?", with_outcome: true });
    expect(AskClarifyRequestSchema.safeParse({ question_line: "How do I bake panettone?", with_outcome: false }).success).toBe(false);
    expect(AskClarifyRequestSchema.parse({ question_line: "How do I bake panettone?" })).toEqual({ question_line: "How do I bake panettone?" });
  });
});

describe("reading the result mark", () => {
  const plain: PurposeLines = { answers: [answerOf(1), { question: "What should the answer give you?", answer: "Which recipe is best" }] };
  const marked: PurposeLines = { answers: [answerOf(1),
    { question: "What should the answer give you?", answer: "A recipe I can follow", result: true, brief: "A full recipe with timings." },
    { question: "Anything else?", answer: "A list", result: true, brief: "A second brief." }] };
  const markedNoBrief: PurposeLines = { answers: [answerOf(1), { question: "What should the answer give you?", answer: "A shopping list", result: true }] };

  it("purposeLinesAskForResult is true only when an answer has `result`", () => {
    expect(purposeLinesAskForResult(marked)).toBe(true);
    expect(purposeLinesAskForResult(markedNoBrief)).toBe(true);
    expect(purposeLinesAskForResult(plain)).toBe(false);
    expect(purposeLinesAskForResult({ matters: "Taste" })).toBe(false);
    expect(purposeLinesAskForResult(null)).toBe(false);
    expect(purposeLinesAskForResult(undefined)).toBe(false);
  });

  it("resultBriefOf gives the first marked answer's brief, else that answer's own words, else null", () => {
    expect(resultBriefOf(marked)).toBe("A full recipe with timings.");
    expect(resultBriefOf(markedNoBrief)).toBe("A shopping list");
    expect(resultBriefOf(plain)).toBeNull();
    expect(resultBriefOf(null)).toBeNull();
    expect(resultBriefOf(undefined)).toBeNull();
  });

  it("the text the question check reads is the same bytes with and without the result mark", () => {
    const line = "How do I bake panettone?";
    const assumedMarked: PurposeLines = { answers: [answerOf(1),
      { question: "What should the answer give you?", answer: "A recipe I can follow", assumed: true, result: true, brief: "A full recipe." }],
    matters: "Taste", harm: true };
    const assumedPlain: PurposeLines = { answers: [answerOf(1),
      { question: "What should the answer give you?", answer: "A recipe I can follow", assumed: true }], matters: "Taste" };
    for (const options of [{ answersSaid: true } as const, undefined]) {
      const withMarks = questionWithPurposeLines(line, assumedMarked, options);
      expect(withMarks).toBe(questionWithPurposeLines(line, assumedPlain, options));
      expect(withMarks).not.toContain("A full recipe.");
    }
    expect(questionWithPurposeLines(line, assumedMarked, { answersSaid: true }))
      .toBe("How do I bake panettone?\n\nWhat should the answer give you? A recipe I can follow.\nTaste");
  });
});
