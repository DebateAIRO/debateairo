import type { CorrectedEndGame, EndGame, EndGameLineState, Notebook, NotebookEntry } from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import type { PromptContract } from "@debateai/providers";
import type { EndGameContracts, EndGameDraft, EndGameGapKind } from "./end-game.js";
import {
  ANSWER_UPDATE_FORM, ANSWER_UPDATE_MOVED_LINES, REPORT_ANSWER_CHECK_FORM, REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT, REPORT_ANSWER_V3_FORM,
  REPORT_WRITER_LATER_VERSION_V2_LINE, REPORT_WRITER_OWN_VIEW_LINE, STRICT_FORM_LINE, reportAnswerV6Contract
} from "./investigation-report.js";
import { STORY_PATHS_V5_ANSWER_FORM, STORY_PATHS_V7_INSTRUCTION } from "./path-final.js";
import { WRITER_ADDRESS_SENTENCE, WRITER_PLACE_SENTENCE } from "./plain-words.js";

/**
 * THE END GAME'S WORDS (design 2026-12-22, section 7; the stage 1 plan's lines L1 to L17). In a debate that asks for a thing, one AI writes
 * it from the notebook (W), another company's AI checks it (X), attackers attack it (J), and its writer repairs it once (K); the first
 * debate's story, the report's answer and the report's check are then told the end game is there (M, L11, L12). The owner approved every
 * text below word for word on 22 December 2026. A text already sealed elsewhere is imported, never typed again, so nothing sealed is
 * edited; a changed word is a new contract id.
 */

/* ----------------------------------------------------------------- the approved instructions */

// OWNER WORDING — APPROVED 22 Dec 2026; sealed.
export const WORDING_W = "Write what the person asked for, from the notebook below. The notebook holds the person's question, what they said "
  + "the answer should give them, what each path settled, what is still open, what was set aside and why, and the examples found on pages. "
  + "Write it out in full first, complete enough for the person to use as it stands: for a thing, every part, one item to a line, with short "
  + "plain headings; for a judgement, the verdict in one sentence, then what it depends on and what would change it. Give it a short title. "
  + "Use everything the paths settled and make the parts fit each other. Where two paths settled the same thing differently, choose, and name "
  + "the choice and the reason. Where something is still open, use the better supported side and mark it as still open, with the other "
  + "option. Where the answer needs something no path settled, give the best you can support and mark it as not argued. For every entry of "
  + "the notebook, say whether you used it or set it aside, and why. Then say, in a few plain sentences each, why it is this version, what "
  + "still stands against it, and what the person should do next. Give the best version the debate supports; never call it the best there is "
  + "unless the paths show that. If the choice turns on something only the person can weigh, say that plainly and set out the versions. Write "
  + "in your own words and never copy a page's wording. Never mention the notebook or how the debate works. Write in the question's language, "
  + "to the person as \"you\".";
// OWNER WORDING — APPROVED 22 Dec 2026; sealed.
export const WORDING_X = "Below are an answer written for a person and the notebook of the debate it was written from. Check two things. First, "
  + "whether the answer takes into account every entry of the notebook that bears on it; an entry used in name only does not count. Second, "
  + "whether it makes sense as a whole: its parts fit each other, it is complete enough to use as it stands, and it claims no more than the "
  + "debate supports. Name each gap, the entry it concerns, and the exact change that closes it. If there is none, say so.";
// OWNER WORDING — APPROVED 22 Dec 2026; sealed.
export const WORDING_J = "Below are an answer written for a person, their question, what they said the answer should give them, and the "
  + "notebook of the debate. Find the one thing most likely to make this answer fail for this person when they use it. Say why, and give the "
  + "exact change that fixes it, with its amounts where it has them. Do not write a different answer. If you find nothing that would make it "
  + "fail, say so.";
// OWNER WORDING — APPROVED 22 Dec 2026; sealed.
export const WORDING_K = "Below are the answer you wrote, the gaps found in it, and what other AIs found when they checked and tested it. Apply "
  + "each change that names a real gap or failure and fits the rest of the answer, and adjust anything that depends on it. Where you do not "
  + "apply one, leave the answer as it is and mark the objection as still open. Return the whole answer, and say in one or two sentences what "
  + "checking changed.";
// OWNER WORDING — APPROVED 22 Dec 2026; sealed.
export const WORDING_M = "The headline is the title of the answer the person asked for. The summary says in two or three sentences why it is "
  + "this version and which of its parts are still open.";
/** L11, the last paragraph of the report's answer writer. */
// OWNER WORDING — APPROVED 22 Dec 2026; sealed.
export const REPORT_ANSWER_END_GAME_PARAGRAPH = "The report opens with the answer the person asked for, which the material holds as "
  + "answer_asked_for. Do not repeat it and do not change anything in it. Say why it is this version, what still stands against it, and what "
  + "the person should do next.";
/** L12, the last paragraph of the report's check. */
// OWNER WORDING — APPROVED 22 Dec 2026; sealed.
export const REPORT_ANSWER_CHECK_END_GAME_PARAGRAPH = "The report opens with the answer the person asked for, which the material holds as "
  + "answer_asked_for. The text must agree with it, must not repeat it, and must claim no more for it than the debate supports.";

/* ----------------------------------------------------------------- the forms (L1 to L5) */

// L1 to L5, OWNER WORDING — APPROVED 22 Dec 2026; sealed. `*_MEMBERS`: the reply's members; `*_LINES`: the sentences after them.
const WRITE_MEMBERS = "\"title\", \"parts\": [{ \"heading\": string | null, \"lines\": [{ \"text\", \"state\": \"settled\" | \"still_open\" | "
  + "\"not_argued\", \"other\": string | null, \"why\": string | null, \"rests_on\": [refs] }] }], \"choices\": [{ \"choice\", \"why\", "
  + "\"rests_on\": [refs] }], \"entries\": [{ \"entry\": ref, \"used\": true | false, \"why\": string | null }], \"why_this_version\", "
  + "\"stands_against\", \"what_next\"";
const WRITE_LINES = "One item to a line; an item with an amount is written `name: amount`. state says whether the debate settled the line. When "
  + "it is still_open, other is the other option, or null when there is none, and why says in one sentence why it is still open; on every "
  + "other line both are null. rests_on names the refs in the material whose facts the line states, copied exactly; a line that is not_argued "
  + "rests on none. choices is empty when no two paths disagreed. entries names every entry of the notebook once; why is null when the entry "
  + "was used. stands_against is \"\" when nothing stands against the answer. No text names a ref. The title and the parts together stay "
  + "under 12,000 characters. answer_length is the length to aim for in why_this_version, stands_against and what_next together.";
const CHECK_MEMBERS = "\"gaps\": [{ \"gap\", \"entry\": ref | null, \"line\": ref | null, \"change\" }]";
const CHECK_LINES = "gaps is empty when you found none. entry is the notebook entry the gap concerns and line the line of the answer it is in, "
  + "each copied exactly, or null when there is none. gap is written in the question's language, in one or two plain sentences the person can "
  + "read.";
const ATTACK_MEMBERS = "\"found\": string | null, \"why\": string | null, \"fix\": string | null, \"line\": ref | null";
const ATTACK_LINES = "When you find nothing that would make the answer fail, all four are null. line is the line of the answer the problem is "
  + "in, copied exactly, or null when it is not in one line. Write in the question's language.";
/** L29, stage 2: what each point that is not settled would change. In the writer's four forms of version 2 alone. */
// OWNER WORDING — APPROVED 23 Dec 2026; sealed.
const WOULD_CHANGE_MEMBERS = "\"would_change\": [{ \"entry\": <the ref of an entry>, \"text\": string | null }, ...]";
const WOULD_CHANGE_LINES = "would_change has one entry for every entry of the notebook that is still open or not argued. text says in one plain "
  + "sentence what could be different in the answer if this were looked into: what the other choice would change, or what the missing part would "
  + "add; null when nothing would change.";
const REPAIR_MEMBERS = "\"checking_changed\": non-empty string";
const REPAIR_LINES = "The answer you wrote is in your_answer and what was found is in findings.";
const AFTER_DIG_MEMBERS = "\"moved\", \"settled\", \"still_open\": { \"text\", \"would_settle\" } | null";

/** L5's sentences: those on `moved`, `settled` and `still_open` that the main-answer update's form has, cut out of it whole. */
function afterDigLinesOf(form: string): string {
  const from = form.indexOf("moved is \"What moved\"");
  const last = "still_open is null.";
  const to = form.indexOf(last, from);
  if (from < 0 || to < 0) throw new TypedDomainError("END_GAME_UPDATE_FORM_MOVED", "the update's form no longer holds the sentences on what a dig changed");
  return form.slice(from, to + last.length);
}
const AFTER_DIG_LINES = afterDigLinesOf(ANSWER_UPDATE_FORM);

const formOf = (members: readonly string[], lines: readonly string[]): string => [STRICT_FORM_LINE, `{ ${members.join(", ")} }`, ...lines].join("\n");

/* ----------------------------------------------------------------- the contracts */

export const END_GAME_WRITE_CONTRACT_ID = "end-game.write.v1" as const;
export const END_GAME_WRITE_AFTER_DIG_CONTRACT_ID = "end-game.write.after-dig.v1" as const;
export const END_GAME_CHECK_CONTRACT_ID = "end-game.check.v1" as const;
export const END_GAME_ATTACK_CONTRACT_ID = "end-game.attack.v1" as const;
export const END_GAME_REPAIR_CONTRACT_ID = "end-game.repair.v1" as const;
export const END_GAME_REPAIR_AFTER_DIG_CONTRACT_ID = "end-game.repair.after-dig.v1" as const;
/** Stage 2: the writer's four, which also say what an open point would change. */
export const END_GAME_WRITE_V2_CONTRACT_ID = "end-game.write.v2" as const;
export const END_GAME_WRITE_AFTER_DIG_V2_CONTRACT_ID = "end-game.write.after-dig.v2" as const;
export const END_GAME_REPAIR_V2_CONTRACT_ID = "end-game.repair.v2" as const;
export const END_GAME_REPAIR_AFTER_DIG_V2_CONTRACT_ID = "end-game.repair.after-dig.v2" as const;
export const STORY_PATHS_END_GAME_CONTRACT_ID = "story.paths.end-game.v1" as const;
export const REPORT_ANSWER_END_GAME_CONTRACT_ID = "report.answer.end-game.v1" as const;
export const REPORT_ANSWER_FOLLOW_UPS_END_GAME_CONTRACT_ID = "report.answer.follow-ups.end-game.v1" as const;
export const REPORT_ANSWER_LATER_END_GAME_CONTRACT_ID = "report.answer.later.end-game.v1" as const;
export const REPORT_ANSWER_LATER_FOLLOW_UPS_END_GAME_CONTRACT_ID = "report.answer.later.follow-ups.end-game.v1" as const;
export const REPORT_ANSWER_CHECK_END_GAME_CONTRACT_ID = "report.answer-check.end-game.v1" as const;

const contract = (contractId: string, paragraphs: readonly string[], answerForm: string): PromptContract =>
  Object.freeze({ contractId, instruction: paragraphs.join("\n\n"), answerForm });

/** W, then the three rules the older writers carry (L13): the person's own view, their place, one form of address. */
const WRITER_PARAGRAPHS = Object.freeze([WORDING_W, REPORT_WRITER_OWN_VIEW_LINE, WRITER_PLACE_SENTENCE, WRITER_ADDRESS_SENTENCE]);

export const END_GAME_WRITE_PROMPT_CONTRACT = contract(END_GAME_WRITE_CONTRACT_ID, WRITER_PARAGRAPHS, formOf([WRITE_MEMBERS], [WRITE_LINES]));
/** After a dig: the writer's words, then the earlier answer's line and what moved (L16). */
export const END_GAME_WRITE_AFTER_DIG_PROMPT_CONTRACT = contract(END_GAME_WRITE_AFTER_DIG_CONTRACT_ID,
  [...WRITER_PARAGRAPHS, REPORT_WRITER_LATER_VERSION_V2_LINE, ANSWER_UPDATE_MOVED_LINES],
  formOf([WRITE_MEMBERS, AFTER_DIG_MEMBERS], [WRITE_LINES, AFTER_DIG_LINES]));
export const END_GAME_CHECK_PROMPT_CONTRACT = contract(END_GAME_CHECK_CONTRACT_ID, [WORDING_X], formOf([CHECK_MEMBERS], [CHECK_LINES]));
export const END_GAME_ATTACK_PROMPT_CONTRACT = contract(END_GAME_ATTACK_CONTRACT_ID, [WORDING_J], formOf([ATTACK_MEMBERS], [ATTACK_LINES]));
export const END_GAME_REPAIR_PROMPT_CONTRACT = contract(END_GAME_REPAIR_CONTRACT_ID, [WORDING_K],
  formOf([WRITE_MEMBERS, REPAIR_MEMBERS], [WRITE_LINES, REPAIR_LINES]));
export const END_GAME_REPAIR_AFTER_DIG_PROMPT_CONTRACT = contract(END_GAME_REPAIR_AFTER_DIG_CONTRACT_ID, [WORDING_K],
  formOf([WRITE_MEMBERS, REPAIR_MEMBERS, AFTER_DIG_MEMBERS], [WRITE_LINES, REPAIR_LINES, AFTER_DIG_LINES]));

/** Stage 2: each the instruction of its version 1, byte for byte, and L29 in the form, after the answer's own members. */
export const END_GAME_WRITE_V2_PROMPT_CONTRACT = contract(END_GAME_WRITE_V2_CONTRACT_ID, [END_GAME_WRITE_PROMPT_CONTRACT.instruction],
  formOf([WRITE_MEMBERS, WOULD_CHANGE_MEMBERS], [WRITE_LINES, WOULD_CHANGE_LINES]));
export const END_GAME_WRITE_AFTER_DIG_V2_PROMPT_CONTRACT = contract(END_GAME_WRITE_AFTER_DIG_V2_CONTRACT_ID,
  [END_GAME_WRITE_AFTER_DIG_PROMPT_CONTRACT.instruction],
  formOf([WRITE_MEMBERS, WOULD_CHANGE_MEMBERS, AFTER_DIG_MEMBERS], [WRITE_LINES, WOULD_CHANGE_LINES, AFTER_DIG_LINES]));
export const END_GAME_REPAIR_V2_PROMPT_CONTRACT = contract(END_GAME_REPAIR_V2_CONTRACT_ID, [END_GAME_REPAIR_PROMPT_CONTRACT.instruction],
  formOf([WRITE_MEMBERS, WOULD_CHANGE_MEMBERS, REPAIR_MEMBERS], [WRITE_LINES, WOULD_CHANGE_LINES, REPAIR_LINES]));
export const END_GAME_REPAIR_AFTER_DIG_V2_PROMPT_CONTRACT = contract(END_GAME_REPAIR_AFTER_DIG_V2_CONTRACT_ID,
  [END_GAME_REPAIR_AFTER_DIG_PROMPT_CONTRACT.instruction],
  formOf([WRITE_MEMBERS, WOULD_CHANGE_MEMBERS, REPAIR_MEMBERS, AFTER_DIG_MEMBERS], [WRITE_LINES, WOULD_CHANGE_LINES, REPAIR_LINES, AFTER_DIG_LINES]));

/** Story v7's words, then M; v5's form, as v7 has. */
export const STORY_PATHS_END_GAME_PROMPT_CONTRACT = contract(STORY_PATHS_END_GAME_CONTRACT_ID, [STORY_PATHS_V7_INSTRUCTION, WORDING_M],
  STORY_PATHS_V5_ANSWER_FORM);

const reportAnswer = (id: string, input: Readonly<{ followUps: boolean; later: boolean }>): PromptContract =>
  contract(id, [reportAnswerV6Contract(input).instruction, REPORT_ANSWER_END_GAME_PARAGRAPH], REPORT_ANSWER_V3_FORM);
export const REPORT_ANSWER_END_GAME_PROMPT_CONTRACT = reportAnswer(REPORT_ANSWER_END_GAME_CONTRACT_ID, { followUps: false, later: false });
export const REPORT_ANSWER_FOLLOW_UPS_END_GAME_PROMPT_CONTRACT = reportAnswer(REPORT_ANSWER_FOLLOW_UPS_END_GAME_CONTRACT_ID, { followUps: true, later: false });
export const REPORT_ANSWER_LATER_END_GAME_PROMPT_CONTRACT = reportAnswer(REPORT_ANSWER_LATER_END_GAME_CONTRACT_ID, { followUps: false, later: true });
export const REPORT_ANSWER_LATER_FOLLOW_UPS_END_GAME_PROMPT_CONTRACT = reportAnswer(REPORT_ANSWER_LATER_FOLLOW_UPS_END_GAME_CONTRACT_ID,
  { followUps: true, later: true });
export const REPORT_ANSWER_CHECK_END_GAME_PROMPT_CONTRACT = contract(REPORT_ANSWER_CHECK_END_GAME_CONTRACT_ID,
  [REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT.instruction, REPORT_ANSWER_CHECK_END_GAME_PARAGRAPH], REPORT_ANSWER_CHECK_FORM);

/** The twelve, in the order engineSealedContracts() appends them, right before stage 2's. */
export const END_GAME_SEALED_CONTRACTS: readonly PromptContract[] = Object.freeze([
  END_GAME_WRITE_PROMPT_CONTRACT, END_GAME_WRITE_AFTER_DIG_PROMPT_CONTRACT, END_GAME_CHECK_PROMPT_CONTRACT, END_GAME_ATTACK_PROMPT_CONTRACT,
  END_GAME_REPAIR_PROMPT_CONTRACT, END_GAME_REPAIR_AFTER_DIG_PROMPT_CONTRACT, STORY_PATHS_END_GAME_PROMPT_CONTRACT,
  REPORT_ANSWER_END_GAME_PROMPT_CONTRACT, REPORT_ANSWER_FOLLOW_UPS_END_GAME_PROMPT_CONTRACT, REPORT_ANSWER_LATER_END_GAME_PROMPT_CONTRACT,
  REPORT_ANSWER_LATER_FOLLOW_UPS_END_GAME_PROMPT_CONTRACT, REPORT_ANSWER_CHECK_END_GAME_PROMPT_CONTRACT
]);

/** Stage 2's four, in the order the engine seal appends them, last. Version 1 of each stays in the seal above: recorded calls name it. */
export const END_GAME_WRITING_SEALED_CONTRACTS: readonly PromptContract[] = Object.freeze([
  END_GAME_WRITE_V2_PROMPT_CONTRACT, END_GAME_WRITE_AFTER_DIG_V2_PROMPT_CONTRACT, END_GAME_REPAIR_V2_PROMPT_CONTRACT,
  END_GAME_REPAIR_AFTER_DIG_V2_PROMPT_CONTRACT
]);

/**
 * The four a writing asks. After a dig the writer and its repair also say what moved; the check and the attack stay the same. The one place
 * that says which version of the writer's words a debate is asked in: version 2, always.
 */
export function endGameContractsOf(input: Readonly<{ afterDig: boolean }>): EndGameContracts {
  return Object.freeze({
    write: input.afterDig ? END_GAME_WRITE_AFTER_DIG_V2_PROMPT_CONTRACT : END_GAME_WRITE_V2_PROMPT_CONTRACT,
    check: END_GAME_CHECK_PROMPT_CONTRACT,
    attack: END_GAME_ATTACK_PROMPT_CONTRACT,
    repair: input.afterDig ? END_GAME_REPAIR_AFTER_DIG_V2_PROMPT_CONTRACT : END_GAME_REPAIR_V2_PROMPT_CONTRACT
  });
}

/** The report's answer writer told of the end game, chosen as `reportAnswerV6Contract` chooses. */
export function reportAnswerEndGameContract(input: Readonly<{ followUps: boolean; later: boolean }>): PromptContract {
  if (input.later) return input.followUps ? REPORT_ANSWER_LATER_FOLLOW_UPS_END_GAME_PROMPT_CONTRACT : REPORT_ANSWER_LATER_END_GAME_PROMPT_CONTRACT;
  return input.followUps ? REPORT_ANSWER_FOLLOW_UPS_END_GAME_PROMPT_CONTRACT : REPORT_ANSWER_END_GAME_PROMPT_CONTRACT;
}

/* ----------------------------------------------------------------- what code writes for the AIs */

// L6, OWNER WORDING — APPROVED 22 Dec 2026.
const GAP_SENTENCES: Readonly<Record<EndGameGapKind, (text: string) => string>> = Object.freeze({
  SETTLED_MISSING: (text) => `The notebook settled this and the answer leaves it out: ${text}`,
  SETTLED_AMOUNT_DIFFERS: (text) => `The notebook settled this with another amount than the answer gives: ${text}`,
  OPEN_NOT_SHOWN: (text) => `The notebook leaves this open and the answer does not say so: ${text}`,
  EXAMPLE_NOT_PLACED: (text) => `The notebook holds this example and the answer neither uses it nor sets it aside: ${text}`,
  ENTRY_NOT_ACCOUNTED: (text) => `The answer does not say whether it used this entry of the notebook or set it aside: ${text}`,
  AMOUNT_NOT_FOUND: (text) => `This line gives an amount that nothing it rests on holds: ${text}`
});

/** One gap code finds, as the writer and the checks read it. `text`: the entry's, or for an amount nothing holds, the line's. */
export function gapSentenceOf(kind: EndGameGapKind, text: string): string {
  return GAP_SENTENCES[kind](text);
}

type MarkedLine = Readonly<{ text: string; state: EndGameLineState; other: string | null; why: string | null }>;

// L7 and L15, OWNER WORDING — APPROVED 22 Dec 2026. The one place the marks stand: `markOf` writes them, `readMarks` finds them again.
const NOT_ARGUED_MARK = "[not argued in this debate]";
const OPEN_MARK = Object.freeze({ start: "[still open: ", other: "; the other option: ", end: "]" });

/** A line's mark; a settled line has none. */
function markOf(line: MarkedLine): string {
  if (line.state === "SETTLED") return "";
  if (line.state === "NOT_ARGUED") return ` ${NOT_ARGUED_MARK}`;
  // No approved mark says "still open" without a reason, and none is ever without one: the reply's schema asks for it, and a finding that
  // opens a line is its reason.
  if (line.why === null) throw new TypedDomainError("END_GAME_OPEN_LINE_WITHOUT_REASON", "a line still open has no reason to show");
  return ` ${OPEN_MARK.start}${line.why}${line.other === null ? "" : `${OPEN_MARK.other}${line.other}`}${OPEN_MARK.end}`;
}

/**
 * A mark's opening in a text: `fixed`, the mark that holds no reason; `within`, a "[" before it is still open; `closesBefore`, how many "]"
 * stand before it.
 */
type MarkStart = Readonly<{ from: number; fixed: boolean; within: boolean; closesBefore: number }>;
/** `closeOf`: where the "]" of each paired "[" ends; `closes`: the place of every "]"; `alone`: those without their pair. */
type MarkedText = Readonly<{ starts: readonly MarkStart[]; closeOf: ReadonlyMap<number, number>; closes: readonly number[]; alone: ReadonlySet<number> }>;

/** One pass over a text, however many marks it holds: an AI's reply is read here before any limit, and the runner waits for it. */
function readMarks(text: string): MarkedText {
  const starts: MarkStart[] = [];
  const closeOf = new Map<number, number>();
  const closes: number[] = [];
  const alone = new Set<number>();
  const open: number[] = [];
  for (let at = 0; at < text.length; at += 1) {
    if (text[at] === "[") {
      const fixed = text.startsWith(NOT_ARGUED_MARK, at);
      if (fixed || text.startsWith(OPEN_MARK.start, at)) starts.push({ from: at, fixed, within: open.length > 0, closesBefore: closes.length });
      open.push(at);
    } else if (text[at] === "]") {
      const from = open.pop();
      if (from === undefined) alone.add(at);
      else closeOf.set(from, at + 1);
      closes.push(at);
    }
  }
  return { starts, closeOf, closes, alone };
}

/**
 * Whether a mark is the last thing in the text up to `end`.
 *  - Inside a "[" that is still open: never, since that bracket's "]" cannot be told from the mark's.
 *  - Its own "]" ends the text.
 *  - Its reason holds a "]" without its pair ("see ] here"), and so does the end of the text; or a "[" without its pair, and the one "]" after
 *    it ends the text. Not when another mark starts on the way there (`lastFrom`, the last one's place): what stands between is the line's.
 *    Never for the fixed mark, which has no reason.
 * The last rule is a guess, and takes a line's own words for the reason's in two forms: "Friday [still open: the date] at six :]", where the
 * line itself ends in a "]" without its pair, and "Butter [still open: a, 180 g [cold]", where the copy lost its own "]".
 */
function endsWithMark({ closeOf, closes, alone }: MarkedText, start: MarkStart, lastFrom: number, end: number): boolean {
  if (start.within) return false;
  const close = closeOf.get(start.from);
  if (close === undefined) return closes[start.closesBefore] === end - 1 && lastFrom === start.from;
  return close === end || (!start.fixed && alone.has(end - 1) && lastFrom < close);
}

/** How many marks a text holds, wherever they stand; one inside another's reason is not a second. */
export function marksIn(text: string): number {
  const marked = readMarks(text);
  const end = text.trimEnd().length;
  const lastFrom = marked.starts.at(-1)?.from ?? 0;
  let count = 0;
  let past = 0;
  for (const start of marked.starts) {
    // An opening with no "]" anywhere after it is no mark.
    if (start.from < past || start.closesBefore === marked.closes.length) continue;
    count += 1;
    past = endsWithMark(marked, start, lastFrom, end) ? end : marked.closeOf.get(start.from) ?? start.from + 1;
  }
  return count;
}

/**
 * A line's text without the marks at its end, each with the space before it. The repairing writer reads its own answer with the marks in it
 * and may copy one; the line's state says the same already. A mark inside a text stays: taking it out could break the sentence.
 */
export function withoutEndMarks(text: string): Readonly<{ text: string; removed: number }> {
  const marked = readMarks(text);
  let end = text.trimEnd().length;
  let last = marked.starts.length - 1;
  let removed = 0;
  // From the last mark to the first: what is cut off holds no bracket that pairs with one before it, so the one reading stays true.
  for (let at = last; at >= 0; at -= 1) {
    const start = marked.starts[at]!;
    if (!endsWithMark(marked, start, marked.starts[last]!.from, end)) continue;
    end = text.slice(0, start.from).trimEnd().length;
    last = at - 1;
    removed += 1;
  }
  return { text: removed === 0 ? text : text.slice(0, end), removed };
}

/** Every break `oneLineText` (packages/contract) refuses. */
const LINE_BREAK = /[\n\r\u000B\u000C\u0085\u2028\u2029]/u;
/** A text on one line: a run of white space that holds a line break is one space. */
const onOneLine = (text: string): string => text.replace(/[\s\u0085]+/gu, (run) => (LINE_BREAK.test(run) ? " " : run));

/**
 * The answer as other AIs read it: its title; each part's heading and its lines, numbered L1, L2, … over all parts, each with its mark; then
 * the reasons and the choices, in the order of the plain text (packages/contract endGamePlainTexts), and what checking changed. The lists of
 * what is open and what was set aside are not in it: only the stored answer has them, and no approved words tell an AI which list is which.
 * Each text is put on one line here (the answer keeps its own breaks), so none can look like a line with a number.
 * A corrected answer is its two texts, in the same order: a correction keeps no line's state, so no line has a number or a mark.
 */
export function endGameText(answer: EndGame | EndGameDraft | CorrectedEndGame): string {
  if ("corrected" in answer) return [...answer.corrected.answer, ...answer.corrected.details].map(onOneLine).join("\n\n");
  const { why_this_version, stands_against, what_next } = "reasons" in answer ? answer.reasons : answer;
  let count = 0;
  const parts = answer.parts.map((part) => [...(part.heading === null ? [] : [onOneLine(part.heading)]), ...part.lines.map((line) => {
    count += 1;
    return `L${String(count)} ${onOneLine(`${line.text}${markOf(line)}`)}`;
  })].join("\n"));
  return [onOneLine(answer.title), ...parts, ...[why_this_version, ...(stands_against === "" ? [] : [stands_against]), what_next,
    ...answer.choices.map((item) => `${item.choice} — ${item.why}`),
    ...(answer.checking_changed === null ? [] : [answer.checking_changed])].map(onOneLine)].join("\n\n");
}

// L9 and L10, OWNER WORDING — APPROVED 22 Dec 2026; the word for CONFLICT and the names of `boxesOf` below: L28, approved 23 Dec 2026.
const KIND_WORDS: Readonly<Record<NotebookEntry["kind"], string>> = Object.freeze({
  BRIEF: "asked for", SETTLED: "settled by a path", ATTACK: "attack and its fix", EXAMPLE: "example found on a page", GAP: "still missing",
  PATH_FAILED: "path without an answer", CONFLICT: "two paths settled this differently"
});
const STATUS_WORDS: Readonly<Record<NotebookEntry["status"], string>> = Object.freeze({
  FOUND: "found", ARGUED: "argued", SETTLED: "settled", OPEN: "still open", SET_ASIDE: "set aside", NOT_ARGUED: "not argued"
});
const ATTACK_WORDS: Readonly<Record<NonNullable<NotebookEntry["attack"]>, string>> = Object.freeze({
  ANSWERED: "answered", DISPUTED: "disputed", UNANSWERED: "unanswered"
});

/**
 * L28's boxes, each only on an entry that has it, so an entry without any is told in the bytes it always was. `belongs_to` is the path's
 * title, as the notebook's entries of that path give it; without one the box is left out: a path's id tells an AI nothing.
 */
function boxesOf({ other, argument, reply, belongs_to }: NotebookEntry, titleOf: ReadonlyMap<string, string>): Readonly<Record<string, string>> {
  const path = belongs_to === undefined ? undefined : titleOf.get(belongs_to);
  return { ...(other === undefined ? {} : { other }), ...(argument === undefined ? {} : { argument }), ...(reply === undefined ? {} : { reply }),
    ...(path === undefined ? {} : { belongs_to: path }) };
}

/**
 * The notebook as every AI reads it: its entries whole, under L17's names and L28's. No point's id, no address, nothing of the writing, and
 * nothing only code reads (`leftover`, `about`, `what`, `extract`).
 */
export function notebookForAi(notebook: Notebook): string {
  const titleOf = new Map(notebook.entries.flatMap(({ path_id, path }) => (path_id === null || path === null ? [] : [[path_id, path] as const])));
  return JSON.stringify(notebook.entries.map((entry) => ({
    ref: entry.ref, kind: KIND_WORDS[entry.kind], status: STATUS_WORDS[entry.status], path: entry.path, text: entry.text,
    attack: entry.attack === null ? null : ATTACK_WORDS[entry.attack],
    page: entry.page === null ? null : { title: entry.page.title, site: entry.page.site }, reason: entry.reason, ...boxesOf(entry, titleOf)
  })));
}
