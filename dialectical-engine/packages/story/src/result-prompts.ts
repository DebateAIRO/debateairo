import { z } from "zod";
import { DEBATE_RESULT_LIMITS, DebateResultSchema } from "@debateai/contract";
import { TypedDomainError, processTalkIssues, replyProseFieldsAt } from "@debateai/kernel";
import type { PromptContract } from "@debateai/providers";
import {
  ANSWER_UPDATE_CHECK_FORM, ANSWER_UPDATE_CHECK_V1_PROMPT_CONTRACT, ANSWER_UPDATE_FORM, REPORT_ANSWER_CHECK_FORM, REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT,
  REPORT_ANSWER_V3_FORM, REPORT_REPLY_ISSUES, answerUpdateV1Contract, reportAnswerV6Contract, type ReportIndex, type ReportReplyCode
} from "./investigation-report.js";
import { STORY_PATHS_V5_ANSWER_FORM, STORY_PATHS_V7_INSTRUCTION } from "./path-final.js";

/**
 * THE RESULT'S WORDS (intent first, part 3a; spec 2026-12-21 §6 part 4 and §7, wordings I to N). When the person asked to be given a thing,
 * one call BUILDS it from what every path settled (I), on paid plans AIs of other companies TEST it (J), and the builder REPAIRS it (K). The
 * answer, its check, the main-answer update, its check and the first debate's story are then told the result is there: each asks a variant
 * of the contract it asks today, its words byte for byte with one paragraph at the end (L for the writers, N for the checks, M for the
 * story), and the checks' forms may name the part "result". Every variant is built here from the sealed contracts' own words and forms, so
 * nothing sealed is edited; a debate with no result asks today's contracts, byte for byte.
 *
 * The reply forms are code's and say only what their members are. Code checks each reply before anyone reads it: every ref it rests on is
 * one the material gives, no ref reaches a text the person reads, and no such text tells the person how the result was made (the issue
 * codes, and so the follow-up sentences, are the report's own). No number rule: the result's amounts are its point.
 */

/* ----------------------------------------------------------------- the sealed wording */

// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.
export const RESULT_BUILD_INSTRUCTION = "Write the result the person asked for, from the material below. The material holds the person's "
  + "question, what they said the answer should give them, what each path of the debate settled, the points argued and the pages read. "
  + "Write the result out in full, complete enough for the person to use as it stands, one item to a line, with short plain headings where "
  + "it has parts. Use what the paths settled, and make the parts fit each other: where two paths pull against each other, choose, and say "
  + "in one line what you chose and why. Where the result needs an amount or a step that no path settled, give the best you can support and "
  + "name those under a last line, \"Not argued in this debate\". Where a path left something disputed, use the better supported side and "
  + "name it under \"Still argued\". Give the best version the debate supports; never call it the best there is unless the paths show that. "
  + "If the paths show that no single version fits and the choice turns on something only the person can weigh, say that plainly and set "
  + "out the versions. Write in your own words and never copy a page's wording. Never mention the material, the paths or how the debate "
  + "works. Write in the question's language, to the person as \"you\".";
// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.
export const RESULT_TEST_INSTRUCTION = "Below is a result written for a person, with their question and what they said the answer should "
  + "give them. Find the one thing most likely to make this result fail for this person when they use it, or the one place where its parts "
  + "do not fit each other. Say why, and give the exact change that fixes it, with its amounts. Do not write a different result.";
// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.
export const RESULT_REPAIR_INSTRUCTION = "Below are the result you wrote and what other AIs found when they tested it. Apply each fix that "
  + "names a real failure and fits the rest of the result, and adjust anything that depends on it. Where you do not apply a fix, leave the "
  + "result as it is and name the objection under \"Still argued\". Return the whole result, and say in one or two sentences what testing "
  + "changed.";
// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.
export const RESULT_ANSWER_WRITER_PARAGRAPH = "The material holds the result the person asked for. The person sees it above your answer. Do "
  + "not repeat it and do not change anything in it. Say why it is this version, what still stands against it, and what the person should "
  + "do next. If it is not proven to be the best, say so plainly and say what would show it.";
// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.
export const RESULT_STORY_PARAGRAPH = "When the material holds a result the person asked for, the headline names that result, and the "
  + "summary says in two or three sentences why it is this version and which of its parts are still argued.";
// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.
export const RESULT_ANSWER_CHECK_PARAGRAPH = "When the material holds a result, the result must be complete enough for the person to use "
  + "without looking anything else up, its parts must fit each other, and it must claim no more than the paths support.";

/* ----------------------------------------------------------------- the forms (code's) */

const STRICT = "Return only one JSON object with exactly this schema and no additional keys:";
const RESULT_FORM_ITEM_LINE = "One item to a line; an item with an amount is written `name: amount`.";
const RESULT_FORM_LINES = `${RESULT_FORM_ITEM_LINE} The items the instruction names under `
  + "\"Not argued in this debate\" go in not_argued and those under \"Still argued\" in still_argued, never in a part.";
/**
 * The repair's last line: the build's with the "Not argued in this debate" clause taken out, no new word, since the repair's instruction
 * (wording K) names only "Still argued" (integration step 1, fix B).
 */
const RESULT_REPAIR_FORM_LINES = `${RESULT_FORM_ITEM_LINE} The items the instruction names under "Still argued" go in still_argued, `
  + "never in a part.";
const resultForm = (repair: boolean): string => [
  STRICT,
  "{",
  "  \"parts\": [{ \"heading\": string | null, \"lines\": [string, ...] }, ...],",
  "  \"not_argued\": [string, ...],",
  "  \"still_argued\": [string, ...],",
  `  "rests_on": [a ref given in the material, ...]${repair ? "," : ""}`,
  ...(repair ? ["  \"testing_changed\": non-empty string"] : []),
  "}",
  repair ? RESULT_REPAIR_FORM_LINES : RESULT_FORM_LINES
].join("\n");
/** The build's form: the result's parts and its two lists, and the refs it rests on. */
export const RESULT_BUILD_FORM = resultForm(false);
/** The repair's form: the build's, and what testing changed. */
export const RESULT_REPAIR_FORM = resultForm(true);
/** A tester's form: what it found, why, and the fix. */
export const RESULT_TEST_FORM = [STRICT, "{", "  \"found\": non-empty string,", "  \"why\": non-empty string,", "  \"fix\": non-empty string", "}"]
  .join("\n");

/** A check's form with "result" as the last part it may name, after `last`: found exactly once, or the module does not load. */
function withResultPart(form: string, last: string): string {
  const from = `${last} | null`;
  if (form.split(from).length !== 2) {
    throw new TypedDomainError("RESULT_CHECK_FORM_MOVED", "a check's form no longer names the part the result is added after exactly once");
  }
  return form.replace(from, `${last} | "result" | null`);
}
export const RESULT_REPORT_ANSWER_CHECK_FORM = withResultPart(REPORT_ANSWER_CHECK_FORM, "\"segments\"");
export const RESULT_ANSWER_UPDATE_CHECK_FORM = withResultPart(ANSWER_UPDATE_CHECK_FORM, "\"still_open\"");

/* ----------------------------------------------------------------- the contracts */

export const RESULT_BUILD_CONTRACT_ID = "result.build.v1" as const;
export const RESULT_TEST_CONTRACT_ID = "result.test.v1" as const;
export const RESULT_REPAIR_CONTRACT_ID = "result.repair.v1" as const;
export const REPORT_ANSWER_RESULT_CONTRACT_ID = "report.answer.result.v1" as const;
export const REPORT_ANSWER_FOLLOW_UPS_RESULT_CONTRACT_ID = "report.answer.follow-ups.result.v1" as const;
export const REPORT_ANSWER_LATER_RESULT_CONTRACT_ID = "report.answer.later.result.v1" as const;
export const REPORT_ANSWER_LATER_FOLLOW_UPS_RESULT_CONTRACT_ID = "report.answer.later.follow-ups.result.v1" as const;
export const REPORT_ANSWER_CHECK_RESULT_CONTRACT_ID = "report.answer-check.result.v1" as const;
export const ANSWER_UPDATE_RESULT_CONTRACT_ID = "answer-update.result.v1" as const;
export const ANSWER_UPDATE_FOLLOW_UPS_RESULT_CONTRACT_ID = "answer-update.follow-ups.result.v1" as const;
export const ANSWER_UPDATE_LATER_RESULT_CONTRACT_ID = "answer-update.later.result.v1" as const;
export const ANSWER_UPDATE_LATER_FOLLOW_UPS_RESULT_CONTRACT_ID = "answer-update.later.follow-ups.result.v1" as const;
export const ANSWER_UPDATE_CHECK_RESULT_CONTRACT_ID = "answer-update-check.result.v1" as const;
export const STORY_PATHS_RESULT_CONTRACT_ID = "story.paths.result.v1" as const;

const contract = (contractId: string, instruction: string, answerForm: string): PromptContract =>
  Object.freeze({ contractId, instruction, answerForm });
/** A sealed contract's own words with one paragraph more at the end, as every sealed writer joins its paragraphs. */
const withParagraph = (base: PromptContract, paragraph: string): string => [base.instruction, paragraph].join("\n\n");

export const RESULT_BUILD_PROMPT_CONTRACT = contract(RESULT_BUILD_CONTRACT_ID, RESULT_BUILD_INSTRUCTION, RESULT_BUILD_FORM);
export const RESULT_TEST_PROMPT_CONTRACT = contract(RESULT_TEST_CONTRACT_ID, RESULT_TEST_INSTRUCTION, RESULT_TEST_FORM);
export const RESULT_REPAIR_PROMPT_CONTRACT = contract(RESULT_REPAIR_CONTRACT_ID, RESULT_REPAIR_INSTRUCTION, RESULT_REPAIR_FORM);

const reportAnswer = (id: string, input: Readonly<{ followUps: boolean; later: boolean }>): PromptContract =>
  contract(id, withParagraph(reportAnswerV6Contract(input), RESULT_ANSWER_WRITER_PARAGRAPH), REPORT_ANSWER_V3_FORM);
export const REPORT_ANSWER_RESULT_PROMPT_CONTRACT = reportAnswer(REPORT_ANSWER_RESULT_CONTRACT_ID, { followUps: false, later: false });
export const REPORT_ANSWER_FOLLOW_UPS_RESULT_PROMPT_CONTRACT = reportAnswer(REPORT_ANSWER_FOLLOW_UPS_RESULT_CONTRACT_ID, { followUps: true, later: false });
export const REPORT_ANSWER_LATER_RESULT_PROMPT_CONTRACT = reportAnswer(REPORT_ANSWER_LATER_RESULT_CONTRACT_ID, { followUps: false, later: true });
export const REPORT_ANSWER_LATER_FOLLOW_UPS_RESULT_PROMPT_CONTRACT = reportAnswer(REPORT_ANSWER_LATER_FOLLOW_UPS_RESULT_CONTRACT_ID,
  { followUps: true, later: true });
export const REPORT_ANSWER_CHECK_RESULT_PROMPT_CONTRACT = contract(REPORT_ANSWER_CHECK_RESULT_CONTRACT_ID,
  withParagraph(REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT, RESULT_ANSWER_CHECK_PARAGRAPH), RESULT_REPORT_ANSWER_CHECK_FORM);

const answerUpdate = (id: string, input: Readonly<{ followUps: boolean; later: boolean }>): PromptContract =>
  contract(id, withParagraph(answerUpdateV1Contract(input), RESULT_ANSWER_WRITER_PARAGRAPH), ANSWER_UPDATE_FORM);
export const ANSWER_UPDATE_RESULT_PROMPT_CONTRACT = answerUpdate(ANSWER_UPDATE_RESULT_CONTRACT_ID, { followUps: false, later: false });
export const ANSWER_UPDATE_FOLLOW_UPS_RESULT_PROMPT_CONTRACT = answerUpdate(ANSWER_UPDATE_FOLLOW_UPS_RESULT_CONTRACT_ID, { followUps: true, later: false });
export const ANSWER_UPDATE_LATER_RESULT_PROMPT_CONTRACT = answerUpdate(ANSWER_UPDATE_LATER_RESULT_CONTRACT_ID, { followUps: false, later: true });
export const ANSWER_UPDATE_LATER_FOLLOW_UPS_RESULT_PROMPT_CONTRACT = answerUpdate(ANSWER_UPDATE_LATER_FOLLOW_UPS_RESULT_CONTRACT_ID,
  { followUps: true, later: true });
export const ANSWER_UPDATE_CHECK_RESULT_PROMPT_CONTRACT = contract(ANSWER_UPDATE_CHECK_RESULT_CONTRACT_ID,
  withParagraph(ANSWER_UPDATE_CHECK_V1_PROMPT_CONTRACT, RESULT_ANSWER_CHECK_PARAGRAPH), RESULT_ANSWER_UPDATE_CHECK_FORM);

/** Story v7's words with M as their own last paragraph (v7 joins its paragraphs with a blank line); v5's form, as v7 has. */
export const STORY_PATHS_RESULT_PROMPT_CONTRACT = contract(STORY_PATHS_RESULT_CONTRACT_ID,
  [STORY_PATHS_V7_INSTRUCTION, RESULT_STORY_PARAGRAPH].join("\n\n"), STORY_PATHS_V5_ANSWER_FORM);

/** The report's answer writer told of the result: whether the material holds follow-up debates, and whether an earlier answer is in it. */
export function reportAnswerResultContract(input: Readonly<{ followUps: boolean; later: boolean }>): PromptContract {
  if (input.later) return input.followUps ? REPORT_ANSWER_LATER_FOLLOW_UPS_RESULT_PROMPT_CONTRACT : REPORT_ANSWER_LATER_RESULT_PROMPT_CONTRACT;
  return input.followUps ? REPORT_ANSWER_FOLLOW_UPS_RESULT_PROMPT_CONTRACT : REPORT_ANSWER_RESULT_PROMPT_CONTRACT;
}

/** The main-answer update's writer told of the result, chosen as `answerUpdateV1Contract` chooses. */
export function answerUpdateResultContract(input: Readonly<{ followUps: boolean; later: boolean }>): PromptContract {
  if (input.later) return input.followUps ? ANSWER_UPDATE_LATER_FOLLOW_UPS_RESULT_PROMPT_CONTRACT : ANSWER_UPDATE_LATER_RESULT_PROMPT_CONTRACT;
  return input.followUps ? ANSWER_UPDATE_FOLLOW_UPS_RESULT_PROMPT_CONTRACT : ANSWER_UPDATE_RESULT_PROMPT_CONTRACT;
}

/**
 * The fourteen, in the order engineSealedContracts() appends them, last: the build, the test and the repair; the report's four answers
 * (plain, follow-ups, later, later with follow-ups) and its check; the update's four in the same order and its check; the story.
 */
export const RESULT_SEALED_CONTRACTS: readonly PromptContract[] = Object.freeze([
  RESULT_BUILD_PROMPT_CONTRACT, RESULT_TEST_PROMPT_CONTRACT, RESULT_REPAIR_PROMPT_CONTRACT,
  REPORT_ANSWER_RESULT_PROMPT_CONTRACT, REPORT_ANSWER_FOLLOW_UPS_RESULT_PROMPT_CONTRACT, REPORT_ANSWER_LATER_RESULT_PROMPT_CONTRACT,
  REPORT_ANSWER_LATER_FOLLOW_UPS_RESULT_PROMPT_CONTRACT, REPORT_ANSWER_CHECK_RESULT_PROMPT_CONTRACT,
  ANSWER_UPDATE_RESULT_PROMPT_CONTRACT, ANSWER_UPDATE_FOLLOW_UPS_RESULT_PROMPT_CONTRACT, ANSWER_UPDATE_LATER_RESULT_PROMPT_CONTRACT,
  ANSWER_UPDATE_LATER_FOLLOW_UPS_RESULT_PROMPT_CONTRACT, ANSWER_UPDATE_CHECK_RESULT_PROMPT_CONTRACT,
  STORY_PATHS_RESULT_PROMPT_CONTRACT
]);

/* ----------------------------------------------------------------- the replies */

/** How many refs one result may rest on. */
export const RESULT_RESTS_ON_MAX = 40 as const;
const ref = z.string().trim().min(1).max(32);
const replyText = z.string().trim().min(1).max(DEBATE_RESULT_LIMITS.testingChangedMaxChars);

/** The result's own members as the contract reads them (its parts and its two lists, the one-line rule included), and the refs. */
const resultReplyShape = {
  parts: DebateResultSchema.shape.parts,
  not_argued: DebateResultSchema.shape.not_argued,
  still_argued: DebateResultSchema.shape.still_argued,
  rests_on: z.array(ref).max(RESULT_RESTS_ON_MAX)
};
export const ResultBuildReplySchema = z.object(resultReplyShape).strict();
export type ResultBuildReply = z.infer<typeof ResultBuildReplySchema>;
/**
 * The most a repair's reply may say of what testing changed: when two repairs changed the result, the stored text is the first's then
 * the second's with one space between (decision 11), so two of the longest still fit `testingChangedMaxChars` (2 x 590 + 1 <= 1200).
 * A schema limit, not wording: the form still says "non-empty string".
 */
export const RESULT_REPAIR_TESTING_CHANGED_MAX_CHARS = 590 as const;
export const ResultRepairReplySchema = z.object({ ...resultReplyShape,
  testing_changed: z.string().trim().min(1).max(RESULT_REPAIR_TESTING_CHANGED_MAX_CHARS) }).strict();
export type ResultRepairReply = z.infer<typeof ResultRepairReplySchema>;
/** A tester's reply: its three texts, each within the size of what testing changed. */
export const ResultTestReplySchema = z.object({ found: replyText, why: replyText, fix: replyText }).strict();
export type ResultTestReply = z.infer<typeof ResultTestReplySchema>;

/** The result's texts a person reads, as the language check and the process-talk check name them. */
export const RESULT_PROSE = Object.freeze(["parts.*.heading", "parts.*.lines.*", "not_argued.*", "still_argued.*", "testing_changed"] as const);

type Issue = Readonly<{ code: "custom"; path: readonly (string | number)[]; message: ReportReplyCode }>;
const issueAt = (message: ReportReplyCode, path: readonly (string | number)[]): Issue => Object.freeze({ code: "custom", path, message });

/** A word shaped like one of the dossier's refs, as the report's own check reads it (investigation-report.ts REPORT_REF_WORD). */
const REF_WORD = /(?<![\p{L}\p{N}])[APGW]\d+(?:\.D\d+)?(?![\p{L}\p{N}])/gu;

/**
 * Code's checks on a build or a repair, in order, the first that finds anything giving the issues: a ref it rests on that the material
 * does not give; a text the person reads that names one of the material's refs (not one its own texts use as an ordinary word); a text
 * the person reads that tells them how the result was made. No number rule (the amounts are the result) and no heading rule.
 */
export function resultReplyIssues(reply: ResultBuildReply | ResultRepairReply, index: ReportIndex): readonly Issue[] {
  if (reply.rests_on.some((name) => !index.refs.has(name))) return Object.freeze([issueAt(REPORT_REPLY_ISSUES.unknownRef, ["rests_on"])]);
  const names = new Set([...index.refs, ...index.cardRefs]);
  const named = replyProseFieldsAt(reply, RESULT_PROSE)
    .filter((field) => (field.text.match(REF_WORD) ?? []).some((word) => names.has(word) && !index.ordinaryRefWords?.has(word)));
  if (named.length > 0) return Object.freeze(named.map((field) => issueAt(REPORT_REPLY_ISSUES.refInProse, field.path)));
  return processTalkIssues(reply, RESULT_PROSE, index.questionLine);
}
