// tests/unit/way-back-saved-questions.test.ts (the end game, stage 1: saved questions and the way back).
// THE WAY BACK, for a question kept before Start: after a switch back to the release before (835a6d892), its page must open what this
// release's page saved, and "Download my data" must work for its owner. That release reads a kept question strictly, all or nothing, and
// it does not know the outcome question, its briefs or the harm mark. Its own reading of a kept question is copied, unchanged, in
// tests/fixtures/way-back-835a6d892/saved-questions.ts. Every question and answer is made up.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AccountReadingLevelSchema, AskClarifyResponseSchema, NamedLanguageSchema, START_STEP_LIMITS, START_STEP_NONE_REASONS, SavedQuestionDocSchema,
  SignedStartListSchema, SignedStartMenuSchema, StartCheckSchema, StartCombineMemberSchema, WEB_CONTRACT_LIMITS, savedQuestionDocFits, savedQuestionFromStore,
  savedQuestionToStore,
  type AskClarifyResponse, type SavedQuestionDoc
} from "@debateai/contract";
import { pathPlanFromMenu } from "../../apps/ui/lib/v4/pathPlan.js";
import { boxOf, boxPlace } from "../../apps/ui/lib/v4/questionBox.js";
import { keptOfSaved, savedDocOf } from "../../apps/ui/lib/v4/savedQuestion.js";
import type { V4StartKept, V4StartReading } from "../../apps/ui/lib/v4/startKept.js";
import * as wayBack from "../fixtures/way-back-835a6d892/saved-questions.js";
import { WAY_BACK_RELEASE } from "../fixtures/way-back-835a6d892/strict-shapes.js";
import { NUCLEAR_MENU, signedList, signedMenu } from "../support/v4-start-menu.js";

const digestOf = (schema: z.ZodType): string =>
  createHash("sha256").update(JSON.stringify(z.toJSONSchema(schema, { unrepresentable: "any", io: "input" }))).digest("hex").slice(0, 16);

const Q = "How do I bake a panettone at home?";
const WHEN = { text: "How long do you have?", answers: ["One day", "Two days"], sentences: ["I have one day.", "I have two days."] };
const PURPOSE = { text: "What do you want the answer for?", answers: ["To bake it on Sunday", "To write about it"],
  sentences: ["I want it to bake on Sunday.", "I want it to write about it."] };
const CARES = { text: "What do you care about most?", answers: ["The taste", "The time it takes"] };
const OUTCOME = { text: "What should the answer give you?", answers: ["A complete recipe", "A judgement with its reasons"],
  sentences: ["What I want to get is: a complete recipe.", "What I want to get is: a judgement with its reasons."],
  briefs: ["The recipe names every amount and every step, in order.", null], assumed: 1 };
const whenPart = { about: 0, phrases: ["in one day", "in two days"], assumed: 1 };
const outcomePart = { about: "outcome" as const, phrases: ["and get a complete recipe", "and get a judgement"], assumed: 0 };
/** The clarifying replies a page can hold since the outcome question, each with what the release before keeps of it. */
const REPLIES: Readonly<Record<string, readonly [AskClarifyResponse, unknown]>> = {
  "every question, the harm mark and the sentence with the outcome in it": [
    { source: "AI", questions: [WHEN], purpose: PURPOSE, cares: CARES, outcome: OUTCOME, harm: true,
      restatement: { parts: [{ text: "You want to bake a panettone " }, whenPart, { text: " " }, outcomePart, { text: "." }] } },
    { source: "AI", questions: [WHEN], purpose: PURPOSE, cares: CARES }],
  "the outcome question beside one other": [{ source: "AI", questions: [WHEN], outcome: OUTCOME }, { source: "AI", questions: [WHEN] }],
  "the harm mark alone": [{ source: "AI", questions: [], purpose: PURPOSE, harm: true }, { source: "AI", questions: [], purpose: PURPOSE }],
  "the outcome question alone": [{ source: "AI", questions: [], outcome: OUTCOME }, { source: "NONE" }]
};
/** What that release reads as it is: every reply without the new members. */
const PLAIN: Readonly<Record<string, AskClarifyResponse | null>> = {
  "a reply without them": { source: "AI", questions: [WHEN], purpose: PURPOSE, cares: CARES,
    restatement: { parts: [{ text: "You want to bake a panettone " }, whenPart, { text: "." }] } },
  "no AI read the question": { source: "NONE" },
  "none had come yet": null
};

const PLAN = pathPlanFromMenu(NUCLEAR_MENU, 5, false);
const BOX = boxPlace(boxOf(Q), { key: OUTCOME.text, text: OUTCOME.sentences[0]! }, [OUTCOME.text]);
const ANSWERS = [{ question: WHEN.text, answer: "Two days", other: false }, { question: OUTCOME.text, answer: "A complete recipe", other: false }];
const LISTS_FOR = { line: BOX.text, answers: [{ question: WHEN.text, answer: "Two days" },
  { question: OUTCOME.text, answer: "A complete recipe", result: true as const, brief: OUTCOME.briefs[0]! }] };

function keptWith(clarify: AskClarifyResponse | null, over: Partial<V4StartKept> = {}): V4StartKept {
  return { v: 1, readLine: Q, box: BOX, sentGoal: { answers: ANSWERS, matters: "" }, clarify, check: { ref: "chk.sig" }, menu: signedMenu(NUCLEAR_MENU),
    lists: [], lateLists: [signedList(3)], end: "READY", plan: PLAN, width: PLAN.width, mode: "thorough", carryOn: true, listsAsked: true,
    listsFor: LISTS_FOR, ...over };
}
const readingWith = (over: Partial<V4StartReading> = {}): V4StartReading => ({ check: { ref: "chk.sig" }, menu: signedMenu(NUCLEAR_MENU), lateLists: [signedList(3)],
  end: "READY", checkedLine: Q, readingLevel: "background", language: { code: "en", name: "English" }, seats: 4, listsAsked: true, listsFor: LISTS_FOR, ...over });
/** The question as the account keeps it: the JSON text the page sent. */
const savedText = (clarify: AskClarifyResponse | null): string => JSON.stringify(savedDocOf({ kept: keptWith(clarify), reading: readingWith() }));
const TIMES = { created_at: "2026-12-23T09:00:00.000Z", updated_at: "2026-12-23T09:05:00.000Z" };

describe(`the way back to ${WAY_BACK_RELEASE}: how that release reads a kept question`, () => {
  // Each digest computed at 835a6d892 from its own contract source; the copied forms and the ones both releases share.
  it.each([
    ["its document", wayBack.SavedQuestionDocSchema, "69ac31b7904bfb9b"], ["its reading half", wayBack.SavedQuestionReadingSchema, "93f4a90807b5f9bd"],
    ["its page half", wayBack.SavedQuestionPageSchema, "c20351f61a502ebf"], ["its clarifying reply", wayBack.AskClarifyResponseSchema, "f54b74220ccfe924"],
    ["shared: the reading level", AccountReadingLevelSchema, "cf2f62262cdebb86"], ["shared: the language", NamedLanguageSchema, "22f772e325485b59"],
    ["shared: a signed list", SignedStartListSchema, "f5bc14e4158fbc51"], ["shared: the signed menu", SignedStartMenuSchema, "a747a160532632bb"],
    ["shared: the check", StartCheckSchema, "d41061656892d148"], ["shared: a combine's member", StartCombineMemberSchema, "a315b697bbce76da"]
  ])("%s is that release's own", (_name, schema, digest) => {
    expect(digestOf(schema)).toBe(digest);
  });

  it("the limits and reasons they are built from are its own", () => {
    expect(createHash("sha256").update(JSON.stringify(START_STEP_LIMITS)).digest("hex").slice(0, 16)).toBe("c98e6444e7e1c27c");
    expect(START_STEP_NONE_REASONS).toEqual(["OFF", "NOT_ASKED", "POOL_EMPTY", "RECORD_DOWN", "CHECK_UNAVAILABLE", "NO_LISTS", "DEADLINE", "TRANSPORT",
      "DRAINING", "UNREADABLE"]);
    expect(WEB_CONTRACT_LIMITS).toMatchObject({ clarifyQuestionsMax: 3, clarifyQuestionMaxChars: 200, clarifyAnswersMin: 2, clarifyAnswersMax: 4,
      clarifyAnswerMaxChars: 120, clarifyRestatementPartsMax: 24, clarifyRestatementTextMaxChars: 500 });
  });

  it("the replies of this file are real ones, and that release refuses each reply with a new member: the reason they are kept apart", () => {
    for (const [reply] of Object.values(REPLIES)) {
      expect(AskClarifyResponseSchema.safeParse(reply).success).toBe(true);
      expect(wayBack.AskClarifyResponseSchema.safeParse(reply).success).toBe(false);
    }
  });
});

describe(`the way back to ${WAY_BACK_RELEASE}: a question this release's page saved`, () => {
  it.each(Object.entries(REPLIES))("%s: that release opens it with its paths and answers, and its owner's data download holds it", (_name, [reply, before]) => {
    const text = savedText(reply);
    const read = wayBack.SavedQuestionDocSchema.safeParse(JSON.parse(text));
    expect(read.success, JSON.stringify(read.error?.issues)).toBe(true);
    // Its page: step 2 as it was left, with the questions it knows.
    const opened = wayBack.keptOfSaved(JSON.parse(text) as wayBack.SavedQuestionDoc)!;
    expect(opened).toMatchObject({ readLine: Q, box: BOX, plan: PLAN, menu: signedMenu(NUCLEAR_MENU), end: "READY", width: PLAN.width, mode: "thorough", carryOn: true });
    expect(opened.sentGoal.answers).toEqual(ANSWERS);
    expect(opened.clarify).toEqual(before);
    // Its data export.
    expect(wayBack.exportedQuestion(text, TIMES)).toMatchObject({ question: BOX.text, read_question: Q,
      answers: ANSWERS.map(({ question, answer }) => ({ question, answer })), paths: PLAN.paths.map(({ title, question }) => ({ title, question })) });
  });

  it.each(Object.entries(REPLIES))("%s: this release's page reads back everything it saved, the outcome question first of all", (_name, [reply]) => {
    const doc = JSON.parse(savedText(reply)) as SavedQuestionDoc;
    expect(SavedQuestionDocSchema.safeParse(doc).success).toBe(true);
    expect(savedQuestionDocFits(doc)).toBe("FITS");
    const { lists: _lists, ...kept } = keptWith(reply);
    expect(keptOfSaved(doc)).toMatchObject(kept);
    expect(keptOfSaved(doc)!.clarify).toEqual(reply);
    // Before "Show me the paths" was pressed: the questions are there, and no path is.
    const early = keptWith(reply, { menu: null, lateLists: [], end: "LEFT_EARLY", listsAsked: false, listsFor: null, plan: { ...PLAN, paths: [], more: [] } });
    const earlyReading = readingWith({ menu: null, lateLists: [], end: "LEFT_EARLY", listsAsked: false, listsFor: null });
    const earlyDoc = JSON.parse(JSON.stringify(savedDocOf({ kept: early, reading: earlyReading }))) as SavedQuestionDoc;
    expect(wayBack.SavedQuestionDocSchema.safeParse(earlyDoc).success).toBe(true);
    expect(keptOfSaved(earlyDoc)).toMatchObject({ clarify: reply, menu: null, listsAsked: false });
  });

  it.each(Object.entries(PLAIN))("%s: kept as it always was, with nothing beside it", (_name, reply) => {
    const doc = JSON.parse(savedText(reply)) as SavedQuestionDoc;
    expect(doc.reading.clarify).toEqual(reply);
    expect(doc.page).not.toHaveProperty("kept_clarify");
    expect(wayBack.SavedQuestionDocSchema.safeParse(doc).success).toBe(true);
    expect(keptOfSaved(doc)!.clarify).toEqual(reply);
  });

  it("a question kept before this change, with the whole reply in its reading, still opens whole", () => {
    const [reply] = Object.values(REPLIES)[0]!;
    const doc = JSON.parse(savedText(null)) as SavedQuestionDoc;
    const older = { ...doc, reading: { ...doc.reading, clarify: reply } };
    expect(SavedQuestionDocSchema.safeParse(older).success).toBe(true);
    expect(keptOfSaved(older)!.clarify).toEqual(reply);
  });

  // What the server keeps for itself of a reading (how far it has come, what its paths were asked for) belongs to the reading, which that
  // release holds to its own members. So it is stored beside the page's own state, where that release lets a member it does not know through.
  it("what the server keeps for itself stands, as the account stores it, where that release reads over it; and comes back where it belongs", () => {
    const doc = JSON.parse(savedText(null)) as SavedQuestionDoc;
    const asked_for = { line: BOX.text, answers: LISTS_FOR.answers };
    const unfinished = { angles: [{ angle_id: "g1", kind: "GENERAL" as const, label: "Made up", focus: "Made up." }], lists_ended: false, at: TIMES.created_at };
    const waiting = { ...doc.reading, menu: null, late_lists: [], end: "LEFT_EARLY" as const };
    for (const reading of [{ ...waiting, asked_for, unfinished }, { ...waiting, unfinished }, { ...doc.reading, asked_for }]) {
      const held: SavedQuestionDoc = { ...doc, reading };
      expect(wayBack.SavedQuestionDocSchema.safeParse(held).success).toBe(false);
      const text = JSON.stringify(savedQuestionToStore(held));
      const read = wayBack.SavedQuestionDocSchema.safeParse(JSON.parse(text));
      expect(read.success, JSON.stringify(read.error?.issues)).toBe(true);
      expect(wayBack.exportedQuestion(text, TIMES)).toMatchObject({ question: BOX.text, read_question: Q });
      expect(wayBack.keptOfSaved(JSON.parse(text) as wayBack.SavedQuestionDoc)).toMatchObject({ readLine: Q, box: BOX, end: reading.end });
      const back = savedQuestionFromStore(JSON.parse(text)) as SavedQuestionDoc;
      expect(back).toEqual(held);
      expect(JSON.stringify(back.page)).toBe(JSON.stringify(doc.page));
      // One stored before this change is read as it is.
      expect(savedQuestionFromStore(held)).toEqual(held);
    }
    // Nothing of the server's own: stored as sent, byte for byte. What is no kept question is given back as it is.
    expect(JSON.stringify(savedQuestionToStore(doc))).toBe(JSON.stringify(doc));
    for (const other of [null, "text", [], {}, { v: 2, page: null }, { v: 1, reading: {}, page: { kept_by_server: { unknown: 1 } } }]) expect(savedQuestionFromStore(other)).toEqual(other);
  });
});
