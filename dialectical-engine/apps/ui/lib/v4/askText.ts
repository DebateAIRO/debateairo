import {
  WEB_CONTRACT_LIMITS, askQuestionMaxBytes, purposeAnswerSentence, type AskClarifyResponse, type ClarifyQuestion, type PurposeAnswer, type PurposeLines
} from "@debateai/contract";
import { t, type MessageCatalog } from "../i18n/translate.js";
import type { DigBriefChoice, DigTarget, OpenQuestionKind, V4DigPick, V4Goal, V4GoalAnswer } from "./types.js";

/*
 * V4 initial (spec 2026-10-28, B2): what is SENT as question_line. The person's D2 choices travel as plain sentences,
 * appended to their question, so nothing is hidden: the ask page shows this exact text before Start. Decision 29: on every
 * language; the clarifying questions and answers are already in the question's language, the lead-ins are catalogue keys.
 * A dig is a follow-up question written the same way.
 */

/**
 * V4 start step, Task 67 (decision 2): the own-angle box left step 2 and its catalogue keys retired in every language. Its
 * English sentence stays known only so a dig sent off English still drops it from an old debate's added lines
 * (offEnglishCarried); nothing writes it any more.
 */
export const RETIRED_ANGLES_SENTENCE_EN = "Please also look at: {list}.";

/** First-shape sentences, only so an old debate's added lines are still recognised when a dig carries them (offEnglishCarried). */
const PLACE_KEYS: readonly string[] = ["v4.askText.place.ANYWHERE", "v4.askText.place.ROMANIA", "v4.askText.place.EU"];
const HORIZON_KEYS: readonly string[] = ["v4.askText.horizon.NOW", "v4.askText.horizon.FIVE_YEARS", "v4.askText.horizon.TWENTY_FIVE_YEARS", "v4.askText.horizon.LONG_RUN"];
const PURPOSE_KEYS: readonly string[] = ["v4.askText.purpose.DECIDE", "v4.askText.purpose.UNDERSTAND", "v4.askText.purpose.WRITE"];
const DIG_KIND_KEYS: Readonly<Record<OpenQuestionKind, string>> = Object.freeze({
  STILL_ARGUED: "v4.digText.kind.STILL_ARGUED",
  OBJECTION: "v4.digText.kind.OBJECTION",
  WOULD_CHANGE: "v4.digText.kind.WOULD_CHANGE"
});

/** One line of the person's own words: runs of spaces and line breaks become one space. */
function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Owner 2026-10-29 (Free plan shape): a Free ask carries at most this many D2 choices; a paid plan has no cap. */
export const FREE_GOAL_CHOICES_MAX = 3;

/**
 * V4 start step, independent review of Task 76g (read-f1): the most answers any ask (and any merge before Start) carries, on every
 * plan: the wire's own room (PurposeLinesSchema and StartMergeRequestSchema, `clarifyQuestionsMax + 2`). One reading never asks
 * more questions than that; the blocks a new reading keeps, and "Put it back", can put more on screen, so the page stops the
 * answers there, the way Free's cap does at FREE_GOAL_CHOICES_MAX. A paid plan otherwise has no cap.
 */
export const GOAL_ANSWERS_MAX = WEB_CONTRACT_LIMITS.clarifyQuestionsMax + 2;

/**
 * V4 start step, Task 76h (read-f8): whether an answer is a real choice. A pressed "Other" with nothing typed in it says nothing
 * (it is never sent), so it is not one.
 */
export function answerCounts(given: V4GoalAnswer): boolean {
  return oneLine(given.answer).length > 0;
}

/** How many D2 choices a goal carries: each question answered (Task 76h: an "Other" only once it has words) and what matters (when not blank). */
export function goalChoiceCount(goal: V4Goal): number {
  return goal.answers.filter(answerCounts).length + (oneLine(goal.matters).length === 0 ? 0 : 1);
}

/**
 * The goal a plan may send. A paid plan: the goal itself. Free: at most FREE_GOAL_CHOICES_MAX choices, the first ones in the order they are sent
 * (the answers, then what matters); the rest are dropped from the end. A goal already within the cap is returned as it is. Task 76h: an
 * empty "Other" counts nothing, so it never takes a real answer's place (it is kept: it sends nothing).
 */
export function goalWithinPlan(goal: V4Goal, planTier: "free" | "premium"): V4Goal {
  if (planTier !== "free" || goalChoiceCount(goal) <= FREE_GOAL_CHOICES_MAX) return goal;
  let counted = 0;
  const answers = goal.answers.filter((given) => {
    if (!answerCounts(given)) return true;
    counted += 1;
    return counted <= FREE_GOAL_CHOICES_MAX;
  });
  const keepsMatters = oneLine(goal.matters).length > 0 && answers.filter(answerCounts).length < FREE_GOAL_CHOICES_MAX;
  return Object.freeze({ answers: Object.freeze(answers), matters: keepsMatters ? goal.matters : "" });
}

/**
 * The answers as sent: one line each; a pressed "Other" with nothing typed says nothing. Task 50b: an answer to one of `cares` (the
 * words of each "What do you care about most?" the page was given) goes marked `cares: true`, offered or typed.
 */
function sentAnswers(goal: V4Goal, cares: readonly string[] = []): readonly PurposeAnswer[] {
  const line = (text: string): string => oneLine(text).slice(0, WEB_CONTRACT_LIMITS.purposeLineMaxChars);
  return goal.answers.flatMap((given) => (oneLine(given.answer).length === 0 ? [] : [{ question: line(given.question), answer: line(given.answer),
    ...(cares.includes(given.question) ? { cares: true as const } : {}) }]));
}

/**
 * The sentences the D2 choices add, in the spec's order: the answers ("Where? Bucharest."), then what matters. The answers are already in the
 * question's language; the lead-in is a catalogue key of `newDebate`, in all 35 languages, read from the page's language.
 */
function goalSentences(goal: V4Goal, catalog: MessageCatalog): readonly string[] {
  const sentences: string[] = sentAnswers(goal).map(purposeAnswerSentence);
  const matters = oneLine(goal.matters);
  if (matters.length > 0) sentences.push(t(catalog, "newDebate.askText.matters", { matters }));
  return sentences;
}

/**
 * Decisions 5 and 29: a goal as the ask's structured `purpose_lines`, whatever the page's language: the debate stores them encrypted and every
 * rewrite, answer update and report reads them. Undefined when none is set. Decision 2: a new ask never sends `angles`; an old debate's stay readable.
 * V4 start step, Task 50b: `cares`, the words of each care question the page was given; an answer to one goes marked (Start's lines
 * only; without it, today's lines byte for byte).
 */
export function purposeLinesOfGoal(goal: V4Goal, cares?: readonly string[]): PurposeLines | undefined {
  const answers = sentAnswers(goal, cares);
  const matters = oneLine(goal.matters).slice(0, WEB_CONTRACT_LIMITS.purposeLineMaxChars);
  if (answers.length === 0 && matters.length === 0) return undefined;
  return { ...(answers.length === 0 ? {} : { answers: [...answers] }), ...(matters.length === 0 ? {} : { matters }) };
}

/**
 * The questions a reply puts on the page, in order: the AI's, then the one about what the answer is for; none when no AI could help
 * (decision 31). V4 start step, Task 76d (owner answer Q4): version 2's "What do you care about most?" shows last, after the purpose
 * question, and is answered like any other.
 */
export function clarifyingQuestions(reply: AskClarifyResponse): readonly ClarifyQuestion[] {
  return reply.source === "AI"
    ? Object.freeze([...reply.questions, ...(reply.purpose === undefined ? [] : [reply.purpose]), ...(reply.cares === undefined ? [] : [reply.cares])])
    : Object.freeze([]);
}

/**
 * V4 start step, Task 76d (owner answer Q5, read-d3, read-f22): one answer as the sentence the question box holds. An offered answer the
 * small AI wrote a sentence for (version 2 of its call, once sealed): that sentence, in the person's own voice ("I mean the next 25
 * years."; for the care question, "What I care about is: keeping bills low."). A typed "Other…" answer, or an answer with no sentence
 * (version 1, or the site's country added by code): today's pair, as the stored lines say it ("Over what time? 2040."). The answer
 * itself still travels as {question, answer} in the purpose lines.
 */
export function answerSentenceOf(question: ClarifyQuestion, given: V4GoalAnswer): string {
  const at = given.other ? -1 : question.answers.indexOf(given.answer);
  const written = at === -1 || question.sentences?.length !== question.answers.length ? undefined : question.sentences[at];
  if (written !== undefined && oneLine(written).length > 0) return oneLine(written);
  const line = (text: string): string => oneLine(text).slice(0, WEB_CONTRACT_LIMITS.purposeLineMaxChars);
  return purposeAnswerSentence({ question: line(given.question), answer: line(given.answer) });
}

/**
 * V4 start step, Task 76g (read-f1): whether two answers say the same words: trimmed, in one Unicode form (NFC), and in the
 * question's language's lower case ("România" and "românia" in "ro").
 */
export function sameAnswerWords(first: string, second: string, locale: string): boolean {
  const said = (text: string): string => text.trim().normalize("NFC").toLocaleLowerCase(locale);
  return said(first) === said(second);
}

/**
 * V4 start step, Task 76g (read-f1): what a new reading does with the answers given before it. `kept`: each answer with the
 * question it now sits under (`to`: the new question's text, or its own question's words for a typed answer); `setAside`: each
 * answer no new question offers, with its question and its place in the earlier list.
 */
export type AnswersAcross = Readonly<{
  kept: readonly Readonly<{ given: V4GoalAnswer; to: string }>[];
  setAside: readonly Readonly<{ given: V4GoalAnswer; question: ClarifyQuestion; at: number }>[];
}>;

/**
 * V4 start step, Task 76g (read-f1, owner "All in this build", 4 Nov night; read-d3): after Back, new words and Next, the new
 * reading keeps the person's answers where it can. `before`: every answer given, with its question as shown, in the earlier
 * list's order. `after` null (the new reading brought nothing back): every answer kept under its own question. An offered answer
 * is kept under the first new question (in shown order, not already taken by another answer) one of whose answers says the same
 * words (sameAnswerWords); none: it is set aside at its place in `before`. A typed answer ("Other…") is always kept, under its own
 * question's words, and a new question asking those very words is its own (it sits there), so no offered answer takes it.
 */
export function answersAcrossReadings(before: readonly Readonly<{ given: V4GoalAnswer; question: ClarifyQuestion }>[],
  after: readonly ClarifyQuestion[] | null, locale: string): AnswersAcross {
  if (after === null) {
    return Object.freeze({ kept: Object.freeze(before.map(({ given, question }) => Object.freeze({ given, to: question.text }))), setAside: Object.freeze([]) });
  }
  const taken = new Set<number>();
  for (const { given, question } of before) {
    if (!given.other) continue;
    const own = after.findIndex((asked, at) => !taken.has(at) && asked.text === question.text);
    if (own !== -1) taken.add(own);
  }
  const kept: Array<Readonly<{ given: V4GoalAnswer; to: string }>> = [];
  const setAside: Array<Readonly<{ given: V4GoalAnswer; question: ClarifyQuestion; at: number }>> = [];
  before.forEach(({ given, question }, at) => {
    if (given.other) {
      kept.push(Object.freeze({ given, to: question.text }));
      return;
    }
    const found = after.findIndex((asked, place) => !taken.has(place) && asked.answers.some((offered) => sameAnswerWords(offered, given.answer, locale)));
    if (found === -1) {
      setAside.push(Object.freeze({ given, question, at }));
      return;
    }
    taken.add(found);
    kept.push(Object.freeze({ given, to: after[found]!.text }));
  });
  return Object.freeze({ kept: Object.freeze(kept), setAside: Object.freeze(setAside) });
}

/**
 * A changed question: an answer stays only while its question is still asked and, unless the person typed it, still offered.
 * V4 start step, Task 76g (read-f1): the ask page no longer drops answers this way; a new reading keeps or sets them aside
 * (answersAcrossReadings).
 */
export function answersStillAsked(answers: readonly V4GoalAnswer[], questions: readonly ClarifyQuestion[]): readonly V4GoalAnswer[] {
  const kept = answers.filter((given) => {
    const asked = questions.find((question) => question.text === given.question);
    return asked !== undefined && (given.other || asked.answers.includes(given.answer));
  });
  return kept.length === answers.length ? answers : Object.freeze(kept);
}

/**
 * Whether a dig of a debate argued in `debateLanguage` (a BCP-47 tag such as "en", "en-GB" or "ro") is framed in English.
 * The dig's framing sentences (`v4.digText.*`) exist only in English, so they go only into a dig of an English debate: a
 * debate in any other language, or one whose language is not known (null, "und"), gets its dig without framing, whatever
 * language the page is shown in, so no English words reach a debate argued in another language. The `v4.digText.*` and
 * `v4.askText.*` templates are also read back here to recognise the English form, so every catalogue, the Romanian one
 * included, keeps them in English.
 */
export function digFramedInEnglish(debateLanguage: string | null): boolean {
  return debateLanguage !== null && debateLanguage.trim().toLowerCase().split(/[-_]/u)[0] === "en";
}

/**
 * The language a dig is written for: the debate's (`debateLanguage`, null when not known) when the caller names it; a
 * caller that does not name it yet (undefined) has the page's locale stand in for it.
 */
export function digLanguageOf(debateLanguage: string | null | undefined, pageLocale: string): string | null {
  return debateLanguage === undefined ? pageLocale : debateLanguage;
}

/** The first blank line: what the person wrote comes before it, the added lines after it. */
const BLANK_LINE = /\n[^\S\n]*\n/;

/**
 * The person's own words in a question_line: the text before the first blank line, trimmed (the whole trimmed text when
 * there is none). Fix wave 1: every V4 title shows this, never the added sentences.
 */
export function ownWords(questionLine: string): string {
  const text = questionLine.trim();
  const at = text.search(BLANK_LINE);
  return at === -1 ? text : text.slice(0, at).trim();
}

/**
 * True when an AI sentence already opens with a page label ("How sure we are: …"), so the label is not printed twice.
 * Case and the label's closing colon or spaces are ignored.
 */
export function startsWithLabel(text: string, label: string): boolean {
  const stem = label.replace(/[\s:：]+$/u, "").toLocaleLowerCase();
  return stem.length > 0 && text.trim().toLocaleLowerCase().startsWith(stem);
}

/** The non-empty lines after the first blank line (the D2 sentences, or a dig's "follows from" chain), trimmed. */
export function addedLines(questionLine: string): readonly string[] {
  const text = questionLine.trim();
  const match = BLANK_LINE.exec(text);
  if (match === null) return [];
  return text.slice(match.index + match[0].length).split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
}

/**
 * The question as sent: the person's words, then (only when a part is set) a blank line and one sentence per part,
 * one per line. No part set: the trimmed question exactly. A blank line inside the person's own words is closed up to
 * one line break, so ownWords() always gets all of them back. `catalog`: the page language's `newDebate`.
 */
export function composeQuestion(question: string, goal: V4Goal, catalog: MessageCatalog): string {
  const asked = question.trim().replace(/\n\s*\n/g, "\n");
  const sentences = goalSentences(goal, catalog);
  return sentences.length === 0 ? asked : `${asked}\n\n${sentences.join("\n")}`;
}

/** W3-4: how a pick is asked: an open question by its kind, a suggestion as written or edited, the person's own view. */
function pickItem(pick: V4DigPick): DigItem {
  if (pick.kind === "OPEN") return { key: DIG_KIND_KEYS[pick.question.kind], text: oneLine(pick.question.text) };
  // V4 start step, Task 60: a "+ N more" item is a path the AIs wrote, asked like a suggestion as written.
  if (pick.kind === "MORE") return { key: "v4.digText.suggestion", text: oneLine(pick.more.question) };
  return { key: pick.kind === "SUGGESTION" ? "v4.digText.suggestion" : "v4.digText.ownView", text: oneLine(pick.text) };
}

function pickText(pick: V4DigPick): string {
  if (pick.kind === "MORE") return pick.more.question;
  return pick.kind === "OPEN" ? pick.question.text : pick.text;
}

/**
 * The plain texts a dig starts from: the path's line, each open question's text, or each pick's text as sent (the toast
 * and the dig link).
 */
export function digTargetQuestions(target: DigTarget): readonly string[] {
  if (target.kind === "path") return [target.path.line];
  if (target.kind === "open") return target.questions.map((question) => question.text);
  return target.picks.map(pickText);
}

type DigItem = Readonly<{ key: string; text: string }>;

/**
 * The items a dig's question asks. W3-4: a dig of picks on a path names the path's current line first (the dig model
 * revision, section 2: the question keeps the parent path's line), then each pick; picks of the main question's own open
 * questions name no path.
 */
function digItems(target: DigTarget): readonly DigItem[] {
  if (target.kind === "path") return [{ key: "v4.digText.path", text: oneLine(target.path.line) }];
  if (target.kind === "open") return target.questions.map((question) => ({ key: DIG_KIND_KEYS[question.kind], text: oneLine(question.text) }));
  const line = target.path === null ? "" : oneLine(target.path.line);
  return [...(line.length === 0 ? [] : [{ key: "v4.digText.path", text: line }]), ...target.picks.map(pickItem)];
}

const ELLIPSIS = "…";
/** Off English, the earlier question is named in these marks alone (no English framing, ASK-1). */
const QUOTE_OPEN = "“";
const QUOTE_CLOSE = "”";

/** The earlier question keeps at least this many characters (code points) when a dig is cut to fit the API's limit. */
export const ROOT_QUESTION_KEEP = 160;
/** R2DIG-5: a dig's own item text is never cut below this many characters (code points), or the whole item if shorter. */
export const DIG_ITEM_FLOOR = 80;

/** At most `max` characters (whole code points, so no emoji is split), with "…" when cut. */
function cut(text: string, max: number): string {
  const points = Array.from(text);
  if (points.length <= max) return text;
  return `${points.slice(0, Math.max(0, max)).join("").trimEnd()}${ELLIPSIS}`;
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

type DigParts = Readonly<{
  items: readonly DigItem[];
  /** The parent's own words on one line. */
  parent: string;
  /** The parent's added lines, kept in order (its D2 sentences and its own "follows from" chain). */
  carried: readonly string[];
  english: boolean;
}>;

function writeDig(parts: DigParts, catalog: MessageCatalog, questionMax: number, itemMax: number,
  carried: readonly string[] = parts.carried): string {
  const texts = parts.items.map((item) => cut(item.text, itemMax));
  const lines = parts.english
    ? parts.items.map((item, index) => t(catalog, item.key, { line: texts[index] ?? "", text: texts[index] ?? "" }))
    : texts;
  const numbered = lines.map((line, index) => `${index + 1}. ${line}`);
  const body = lines.length <= 1
    ? (lines[0] ?? "")
    : (parts.english ? [t(catalog, "v4.digText.together"), ...numbered] : numbered).join("\n");
  if (parts.parent.length === 0) return body;
  const parent = cut(parts.parent, questionMax);
  const context = parts.english
    ? t(catalog, "v4.digText.context", { question: parent })
    : `${QUOTE_OPEN}${parent}${QUOTE_CLOSE}`;
  const tail = [context, ...carried].join("\n");
  return body.length === 0 ? tail : `${body}\n\n${tail}`;
}

/** The largest value in [low, high] for which `fits` holds (fits is monotone: true up to some point), or null. */
function largestFitting(low: number, high: number, fits: (value: number) => boolean): number | null {
  if (high < low || !fits(low)) return null;
  let best = low;
  let top = high;
  while (best < top) {
    const middle = Math.ceil((best + top) / 2);
    if (fits(middle)) best = middle;
    else top = middle - 1;
  }
  return best;
}

/** The quoted earlier question when this whole line is the non-English context line (“…”), else null. */
function quotedLine(line: string): string | null {
  return line.length > QUOTE_OPEN.length + QUOTE_CLOSE.length && line.startsWith(QUOTE_OPEN) && line.endsWith(QUOTE_CLOSE)
    ? line.slice(QUOTE_OPEN.length, line.length - QUOTE_CLOSE.length).trim()
    : null;
}

/** The earlier question named by an English context line ("This follows from an earlier question: “…”"), else null. */
function englishContext(line: string, catalog: MessageCatalog): string | null {
  const match = templatePattern(t(catalog, "v4.digText.context"), "question").exec(line);
  const question = match?.[1]?.trim();
  return question === undefined || question.length === 0 ? null : question;
}

/** The earlier question a context line names, in either form (English or quoted), else null. */
function contextQuestion(line: string, catalog: MessageCatalog): string | null {
  return englishContext(line, catalog) ?? quotedLine(line);
}

/** The first-shape D2 sentence templates, English only: a carried line matching one is an English catalogue sentence. */
const GOAL_SENTENCE_KEYS: readonly string[] = [
  ...PLACE_KEYS,
  "v4.askText.place.OTHER",
  ...HORIZON_KEYS,
  ...PURPOSE_KEYS,
  "v4.askText.matters"
];

function isGoalSentence(line: string, catalog: MessageCatalog): boolean {
  return GOAL_SENTENCE_KEYS.some((key) => templatePattern(t(catalog, key), "").test(line))
    || templatePattern(RETIRED_ANGLES_SENTENCE_EN, "").test(line);
}

/**
 * R2DIG-9: the parent's added lines as a dig sent off English carries them: an English context line becomes its quoted
 * form, an English D2 sentence is dropped, any other line (already quoted) is kept. No English catalogue text is sent.
 */
function offEnglishCarried(lines: readonly string[], catalog: MessageCatalog): readonly string[] {
  return lines.flatMap((line) => {
    const english = englishContext(line, catalog);
    if (english !== null) return [`${QUOTE_OPEN}${english}${QUOTE_CLOSE}`];
    return isGoalSentence(line, catalog) ? [] : [line];
  });
}

/** R2DIG-5 step 2: a carried context line with its quoted earlier question cut to ROOT_QUESTION_KEEP; other lines as they are. */
function shortenContext(line: string, catalog: MessageCatalog): string {
  const english = englishContext(line, catalog);
  if (english !== null) return t(catalog, "v4.digText.context", { question: cut(english, ROOT_QUESTION_KEEP) });
  const quoted = quotedLine(line);
  return quoted === null ? line : `${QUOTE_OPEN}${cut(quoted, ROOT_QUESTION_KEEP)}${QUOTE_CLOSE}`;
}

/**
 * A dig's question_line: what to look into (the path's line, or one or several open questions, each asked by its kind),
 * then a blank line, the line naming the earlier question in its own words, and the earlier question's added lines
 * (ASK-6: a dig keeps the person's country/time/purpose lines, and a dig of a dig keeps the chain, without nesting the
 * whole earlier text inside the quote). For a debate not argued in English (`debateLanguage`, digFramedInEnglish; ASK-1):
 * the item text(s) alone, numbered when several, then the earlier question's own words in quotes, with no English
 * framing; the carried lines lose their English too (R2DIG-9). It always fits the API's question limit (askQuestionMaxBytes,
 * UTF-8 bytes), shortening in this order (R2DIG-5): the earlier question (down to ROOT_QUESTION_KEEP), then the earlier questions quoted inside the carried
 * context lines (to ROOT_QUESTION_KEEP), then the carried lines dropped from the end, and only then the item texts
 * (never below DIG_ITEM_FLOOR characters), so what the person digs into is the last thing cut.
 * With `brief` (the dig started from its brief), the question is the brief's (briefParts below), in every language.
 */
export function digQuestion(target: DigTarget, parentQuestionLine: string, catalog: MessageCatalog, debateLanguage: string | null,
  brief?: DigBriefChoice): string {
  const english = digFramedInEnglish(debateLanguage);
  const added = addedLines(parentQuestionLine);
  if (brief !== undefined) return fitDig(briefParts(brief, parentQuestionLine, added, english, catalog), catalog);
  return fitDig({
    items: digItems(target),
    parent: oneLine(ownWords(parentQuestionLine)),
    carried: english ? added : offEnglishCarried(added, catalog),
    english
  }, catalog);
}

/**
 * A dig started from its brief: the brief's question as the person left it, alone, with no fixed wording around it in any language;
 * then the earlier question in quotes, as a dig off English names it; then the person's answers to the brief's questions, each as the
 * sentence a new question carries them in ("Where? Bucharest.", purposeAnswerSentence), first among the carried lines so they are the
 * last to go when the dig must be cut to fit; then the brief's note for the debaters (what is already found, the candidates, what counts
 * as settled), which every call of the dig that reads its question reads with it; then the earlier question's own added lines (in English
 * only into a dig of an English debate, as today).
 */
function briefParts(brief: DigBriefChoice, parentQuestionLine: string, added: readonly string[], english: boolean, catalog: MessageCatalog): DigParts {
  const line = (text: string): string => oneLine(text).slice(0, WEB_CONTRACT_LIMITS.purposeLineMaxChars);
  const answers = brief.answers.filter((given) => oneLine(given.answer).length > 0)
    .map((given) => purposeAnswerSentence({ question: line(given.question), answer: line(given.answer) }));
  const note = oneLine(brief.note ?? "");
  return {
    items: [{ key: "", text: oneLine(brief.question) }],
    parent: oneLine(ownWords(parentQuestionLine)),
    // Dropped from the end when the question must be cut: the earlier question's own lines first, then the note, the person's answers last.
    carried: [...answers, ...(note.length === 0 ? [] : [note]), ...(english ? added : offEnglishCarried(added, catalog))],
    // No catalogue wording is written around the brief's question, so it is written as a dig off English is.
    english: false
  };
}

/** A dig's parts, written to fit the API's question limit (the order of digQuestion's cuts). */
function fitDig(parts: DigParts, catalog: MessageCatalog): string {
  const limit = askQuestionMaxBytes();
  const parentLength = Array.from(parts.parent).length;
  const itemLength = Math.max(0, ...parts.items.map((item) => Array.from(item.text).length));
  const write = (questionMax: number, itemMax: number, carried: readonly string[]) =>
    writeDig(parts, catalog, questionMax, itemMax, carried);
  const fits = (questionMax: number, itemMax: number, carried: readonly string[]) =>
    byteLength(write(questionMax, itemMax, carried)) <= limit;
  if (fits(parentLength, itemLength, parts.carried)) return write(parentLength, itemLength, parts.carried);
  const keep = Math.min(parentLength, ROOT_QUESTION_KEEP);
  // The longest earlier question that fits with the items whole and these carried lines, or null.
  const withWholeItems = (carried: readonly string[]): string | null => {
    const questionMax = largestFitting(keep, parentLength, (value) => fits(value, itemLength, carried));
    return questionMax === null ? null : write(questionMax, itemLength, carried);
  };
  // (1) The earlier question is cut.
  const first = withWholeItems(parts.carried);
  if (first !== null) return first;
  // (2) The earlier questions quoted inside the carried context lines are cut.
  const shortened = parts.carried.map((line) => shortenContext(line, catalog));
  const second = withWholeItems(shortened);
  if (second !== null) return second;
  // (3) Carried lines are dropped from the end.
  for (let count = shortened.length - 1; count >= 0; count -= 1) {
    const third = withWholeItems(shortened.slice(0, count));
    if (third !== null) return third;
  }
  // (4) Only now the items themselves, never below the floor.
  const floor = Math.min(itemLength, DIG_ITEM_FLOOR);
  const itemMax = largestFitting(floor, itemLength, (value) => fits(keep, value, []));
  if (itemMax !== null) return write(keep, itemMax, []);
  // Only items far longer than the limit get here: send the first bytes rather than a refused ask.
  const whole = write(keep, floor, []);
  let end = Array.from(whole).length;
  while (end > 0 && byteLength(cut(whole, end)) > limit) end = Math.floor(end * 0.9);
  return cut(whole, end);
}

/**
 * Whether `sent` (a dig's question_line as it went) asks exactly what a dig of `target` from `parentQuestionLine` asks,
 * spaces closed up, in either form: framed in English or without framing. A dig already sent in the other form than its
 * debate's language now gives (one framed by an English page for a debate in another language) is still the same dig.
 */
export function sameDigAsked(target: DigTarget, parentQuestionLine: string, sent: string, catalog: MessageCatalog): boolean {
  const asked = (line: string): string => line.replace(/\s+/gu, " ").trim();
  const line = asked(sent);
  return asked(digQuestion(target, parentQuestionLine, catalog, "en")) === line
    || asked(digQuestion(target, parentQuestionLine, catalog, null)) === line;
}

// ── Reading a dig back (fix wave 1, Decision A: digs are found again from the account's question list) ──────────────

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A whole-line pattern from a catalogue template: the named placeholder captures, any other placeholder matches anything. */
function templatePattern(template: string, capture: string): RegExp {
  const pieces = template.split(/(\{[A-Za-z][A-Za-z0-9_]*\})/);
  const source = pieces.map((piece) => {
    if (piece === `{${capture}}`) return "(.*)";
    if (/^\{[A-Za-z][A-Za-z0-9_]*\}$/.test(piece)) return ".*";
    return escapeRegExp(piece);
  }).join("");
  return new RegExp(`^${source}$`, "u");
}

/** What kind of line a dig item was written as (English only; null off English or when no template matches). */
export type DigItemKind = OpenQuestionKind | "PATH" | "SUGGESTION" | "OWN_VIEW";

/** The item text inside one dig line: the kind/path template's {text}/{line}, or the line itself when none matches. */
function itemText(line: string, catalog: MessageCatalog): Readonly<{ text: string; kind: DigItemKind | null }> {
  const templates: ReadonlyArray<readonly [string, string, DigItemKind]> = [
    [t(catalog, "v4.digText.path"), "line", "PATH"],
    [t(catalog, "v4.digText.suggestion"), "text", "SUGGESTION"],
    [t(catalog, "v4.digText.ownView"), "text", "OWN_VIEW"],
    ...(Object.entries(DIG_KIND_KEYS) as Array<[OpenQuestionKind, string]>)
      .map(([kind, key]) => [t(catalog, key), "text", kind] as const)
  ];
  for (const [template, capture, kind] of templates) {
    const match = templatePattern(template, capture).exec(line);
    if (match?.[1] !== undefined) return { text: match[1].trim(), kind };
  }
  return { text: line, kind: null };
}

const NUMBERED = /^\d+\.\s+/;

/** Everything a dig's question_line says about where it came from (digIndex reads it to find the one parent). */
export type DigDetail = Readonly<{
  /** The earlier question's own words, as quoted (possibly cut with "…"). */
  parentQuestion: string;
  /** The item texts, framing and numbering taken off. */
  items: readonly string[];
  /** Per item: the template it was written with (English form only), else null. */
  kinds: readonly (DigItemKind | null)[];
  /** The earlier question's added lines the dig carried (after its own context line), possibly cut or shortened. */
  carried: readonly string[];
  /** true: the English form; false: the form sent off English (quoted context line). */
  english: boolean;
}>;

/**
 * parseDigQuestion with what digIndex needs to tell two earlier questions with the same words apart (R2DIG-1/R2REG-1)
 * and to place a "what would change it" item (R2DIG-4). null when the text is not a dig.
 */
export function parseDigDetail(questionLine: string, catalog: MessageCatalog): DigDetail | null {
  const added = addedLines(questionLine);
  // digQuestion always writes its own context line first after the blank line; later ones belong to earlier questions
  // (a dig of a dig), so only the first added line is read (a dig started off English from an English one stays right).
  const first = added[0];
  if (first === undefined) return null;
  const fromEnglish = englishContext(first, catalog);
  const english = fromEnglish !== null;
  const parentQuestion = fromEnglish ?? quotedLine(first);
  if (parentQuestion === null || parentQuestion.length === 0) return null;
  const together = t(catalog, "v4.digText.together").trim();
  const lines = ownWords(questionLine).split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
  const listed = lines.length > 1 || (english && lines[0] === together);
  const read = lines
    .filter((line, index) => !(english && index === 0 && line === together))
    .map((line) => (listed ? line.replace(NUMBERED, "") : line))
    .map((line) => (english ? itemText(line, catalog) : { text: line, kind: null }))
    .map((item) => ({ text: item.text.trim(), kind: item.kind }))
    .filter((item) => item.text.length > 0);
  return Object.freeze({
    parentQuestion,
    items: Object.freeze(read.map((item) => item.text)),
    kinds: Object.freeze(read.map((item) => item.kind)),
    carried: Object.freeze(added.slice(1)),
    english
  });
}

/**
 * The inverse of digQuestion: the earlier question's own words (from the FIRST context line, the first added line) and
 * the item texts (kind, path and "together" framing and "1. " numbering taken off, using the catalogue's templates).
 * null when the text is not a dig. Both forms are read: the English one, and the one sent off English (the first added
 * line in quotes).
 */
export function parseDigQuestion(questionLine: string, catalog: MessageCatalog):
  Readonly<{ parentQuestion: string; items: readonly string[] }> | null {
  const detail = parseDigDetail(questionLine, catalog);
  return detail === null ? null : Object.freeze({ parentQuestion: detail.parentQuestion, items: detail.items });
}

/**
 * dig-f30: what a dig looked into, in the person's own words: its picks with the site's framing ("Look deeper into this
 * part of the answer: …", "Does this hold up, and when? …", the "together" heading, "1. ") taken off. Also for a dig
 * whose text carries no context line (one the account knows only by its dig link): its first part, read the same way.
 * Never empty: at worst the dig's first part as it was sent.
 */
export function digPicksOf(questionLine: string, catalog: MessageCatalog): readonly string[] {
  const detail = parseDigDetail(questionLine, catalog);
  if (detail !== null && detail.items.length > 0) return detail.items;
  const together = t(catalog, "v4.digText.together").trim();
  const lines = ownWords(questionLine).split("\n").map((line) => line.trim()).filter((line) => line.length > 0 && line !== together);
  const listed = lines.length > 1;
  const items = lines
    .map((line) => (listed ? line.replace(NUMBERED, "") : line))
    .map((line) => itemText(line, catalog).text.trim())
    .filter((text) => text.length > 0);
  return Object.freeze(items.length > 0 ? items : [ownWords(questionLine)]);
}

/**
 * Whether `shown` is `full`, once spaces are closed up, or `full` cut to fit the API's limit: "…" at the end, `full`
 * strictly longer, and at least `floor` characters of `full` kept (less only the spaces the cut trims). R2DIG-8: a
 * question that really ends in "…" is then not read as a cut of a longer one.
 */
function sameCutText(shown: string, full: string, floor: number): boolean {
  const a = oneLine(shown);
  const b = oneLine(full);
  if (a.length === 0 || b.length === 0) return false;
  if (a === b) return true;
  if (!a.endsWith(ELLIPSIS)) return false;
  const prefix = a.slice(0, -ELLIPSIS.length).trimEnd();
  if (prefix.length === 0 || prefix.length >= b.length || !b.startsWith(prefix)) return false;
  // Both are leading parts of b, so their lengths compare like their code point counts.
  const shortestCut = Array.from(b).slice(0, Math.max(1, floor)).join("").trimEnd();
  return prefix.length >= shortestCut.length;
}

/**
 * Whether two question texts are the same once spaces are closed up. A text cut to fit the API's limit ("…" at the end)
 * matches the longer text it was cut from.
 */
export function sameQuestionText(shown: string, full: string): boolean {
  return sameCutText(shown, full, 1);
}

/** R2DIG-8: an earlier question as a dig names it: exact, or cut but keeping at least ROOT_QUESTION_KEEP characters. */
export function sameParentText(shown: string, full: string): boolean {
  return sameCutText(shown, full, ROOT_QUESTION_KEEP);
}

/** R2DIG-8: a dig item and a map text: exact, or cut but keeping at least DIG_ITEM_FLOOR characters. */
export function sameItemText(shown: string, full: string): boolean {
  return sameCutText(shown, full, DIG_ITEM_FLOOR);
}

function sameCarriedLine(shown: string, full: string, catalog: MessageCatalog): boolean {
  const shownQuestion = contextQuestion(shown, catalog);
  const fullQuestion = contextQuestion(full, catalog);
  if (shownQuestion !== null && fullQuestion !== null) return sameParentText(shownQuestion, fullQuestion);
  return oneLine(shown) === oneLine(full);
}

/**
 * R2DIG-1 / R2REG-1: how the lines a dig carried compare with a candidate parent's added lines. "EQUAL": the same lines;
 * "LEADS": the dig's lines are the candidate's first ones (the byte cap drops carried lines only from the end); "NONE".
 * A context line cut for length still matches the line it was cut from; off English the candidate's lines are first
 * mapped the way a dig sent off English carries them (R2DIG-9).
 */
export function carriedMatch(dig: DigDetail, parentQuestionLine: string, catalog: MessageCatalog): "EQUAL" | "LEADS" | "NONE" {
  const added = addedLines(parentQuestionLine);
  const lines = dig.english ? added : offEnglishCarried(added, catalog);
  if (dig.carried.length > lines.length) return "NONE";
  for (const [index, shown] of dig.carried.entries()) {
    if (!sameCarriedLine(shown, lines[index] ?? "", catalog)) return "NONE";
  }
  return dig.carried.length === lines.length ? "EQUAL" : "LEADS";
}

/**
 * What the page's crisis check reads: the question as typed, or in a dig the person's own views (never the AI's suggestions or the dig's AI-written question).
 * V4 start step, Task 68: then the person's own words in the paths Start hands over (`V4StartHandOver.ownWords`), so everything the person wrote is read first.
 */
export function crisisWordsOf(origin: "ask" | "dig", question: string, parent: Readonly<{ picks?: readonly Readonly<{ kind: string; text: string }>[] | undefined }> | null,
  startOwnWords: readonly string[] = []): readonly string[] {
  const words = origin === "dig" ? (parent?.picks ?? []).filter((pick) => pick.kind === "OWN_VIEW").map((pick) => pick.text) : [question];
  return startOwnWords.length === 0 ? words : [...words, ...startOwnWords];
}
