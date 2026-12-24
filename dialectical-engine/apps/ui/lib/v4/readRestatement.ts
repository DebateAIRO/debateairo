import { WEB_CONTRACT_LIMITS, assumedPurposeAnswersOf, type AskClarifyResponse, type ClarifyQuestion, type ClarifyRestatement, type PurposeAnswer, type PurposeLines } from "@debateai/contract";
import { answerCounts } from "./askText.js";
import type { V4Goal } from "./types.js";

/*
 * Design Document v2 (16b), "How we read your question": the clarifying reply may say the question back in one sentence
 * (`restatement`). Some stretches of it stand for a clarifying question's answer. While the person has given that question no real
 * answer, the stretch shows the words of the answer the AI assumed; once they have, it shows their answer's words (the AI's phrase
 * for an offered answer, or the words they typed under "Other…"). The question box and the person's own answers are sent as
 * before. An assumption the person left unchanged binds the investigation too (owner answer of 17 Nov 2026): at Start, while the
 * sentence is on screen, it goes with the answers, marked `assumed` (`assumedAnswersOf`, `withAssumedAnswers`); the question's
 * own words never say it. Nothing here is kept in the browser.
 */

/**
 * Which question a stretch stands for: its place among the reply's own questions, or the purpose or the care question. Intent first
 * (Task 4): or the outcome question ("What should the answer give you?").
 */
export type ReadAbout = number | "purpose" | "cares" | "outcome";

/** One stretch of the sentence: plain words, or the words standing for one question's answer. */
export type ReadPart =
  | Readonly<{ kind: "TEXT"; text: string }>
  | Readonly<{
    kind: "ANSWER";
    about: ReadAbout;
    /** The clarifying question's words (the page's answers go by them). */
    question: string;
    /** The answer the AI assumed, as the question offers it. */
    assumedAnswer: string;
    /** What the sentence says here. */
    words: string;
    /** The person's own choice (true), or the AI's assumption (false). */
    chosen: boolean;
    /** The words are the person's own, typed under "Other…" (never AI text). */
    typed: boolean;
  }>;

type AiReply = Extract<AskClarifyResponse, { source: "AI" }>;

/** One line: runs of spaces and line breaks become one space. */
function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** The sentence of a reply, when it has one. */
export function restatementOf(reply: AskClarifyResponse | null): ClarifyRestatement | null {
  return reply !== null && reply.source === "AI" ? reply.restatement ?? null : null;
}

function questionOf(reply: AiReply, about: ReadAbout): ClarifyQuestion | undefined {
  return about === "purpose" ? reply.purpose : about === "cares" ? reply.cares : about === "outcome" ? reply.outcome : reply.questions[about];
}

/**
 * The sentence's stretches as the page shows them now. An answer counts only once it says something (an "Other…" with nothing typed
 * says nothing, so the assumption still shows). An offered answer shows the AI's phrase for it; an answer the reply does not offer
 * (one the page added, such as the site's country) shows its own words. A stretch whose question the reply does not hold, or whose
 * phrases do not match its answers (the contract refuses both), is left out.
 */
export function readParts(reply: AiReply, goal: V4Goal): readonly ReadPart[] {
  const parts: ReadPart[] = [];
  for (const part of reply.restatement?.parts ?? []) {
    if (!("about" in part)) {
      parts.push({ kind: "TEXT", text: part.text });
      continue;
    }
    const question = questionOf(reply, part.about);
    const assumedAnswer = question?.answers[part.assumed];
    const assumedWords = part.phrases[part.assumed];
    if (question === undefined || assumedAnswer === undefined || assumedWords === undefined) continue;
    const given = goal.answers.find((one) => one.question === question.text);
    const common = { kind: "ANSWER" as const, about: part.about, question: question.text, assumedAnswer };
    if (given === undefined || !answerCounts(given)) {
      parts.push({ ...common, words: assumedWords, chosen: false, typed: false });
    } else if (given.other) {
      parts.push({ ...common, words: oneLine(given.answer), chosen: true, typed: true });
    } else {
      const phrase = part.phrases[question.answers.indexOf(given.answer)];
      parts.push({ ...common, words: phrase ?? oneLine(given.answer), chosen: true, typed: false });
    }
  }
  return Object.freeze(parts);
}

/**
 * The assumptions the sentence shows now, as answers Start sends: one for each stretch still showing the AI's assumed answer (the
 * person gave its question no answer that says something), marked `assumed`, in the sentence's order. Never marked `cares`: an
 * assumed care is not a goal the person stated.
 */
export function assumedAnswersOf(parts: readonly ReadPart[]): readonly PurposeAnswer[] {
  const line = (text: string): string => oneLine(text).slice(0, WEB_CONTRACT_LIMITS.purposeLineMaxChars);
  const seen = new Set<string>();
  const assumed: PurposeAnswer[] = [];
  for (const part of parts) {
    if (part.kind !== "ANSWER" || part.chosen || seen.has(part.question)) continue;
    const question = line(part.question);
    const answer = line(part.assumedAnswer);
    if (question.length === 0 || answer.length === 0) continue;
    seen.add(part.question);
    assumed.push({ question, answer, assumed: true });
  }
  return Object.freeze(assumed);
}

/**
 * Intent first (plan 2026-12-21, Task 4): the outcome question's own assumed answer (its `assumed`, counted from 1) while the person
 * has given that question no answer that says something, as Start sends it: marked `assumed`, and `result` with its brief when that
 * brief is not null. It binds the run whether or not the sentence that says the question back shows (unlike `assumedAnswersOf`).
 * Null with no AI reply, no outcome question, no assumed answer, or an answer given.
 */
export function outcomeAssumedAnswerOf(reply: AskClarifyResponse | null, goal: V4Goal): PurposeAnswer | null {
  const outcome = reply !== null && reply.source === "AI" ? reply.outcome : undefined;
  if (outcome === undefined || outcome.assumed === undefined) return null;
  if (goal.answers.some((given) => given.question === outcome.text && answerCounts(given))) return null;
  const line = (text: string): string => oneLine(text).slice(0, WEB_CONTRACT_LIMITS.purposeLineMaxChars);
  const question = line(outcome.text);
  const answer = line(outcome.answers[outcome.assumed - 1] ?? "");
  if (question.length === 0 || answer.length === 0) return null;
  const brief = line(outcome.briefs[outcome.assumed - 1] ?? "");
  return Object.freeze({ question, answer, assumed: true as const, ...(brief.length === 0 ? {} : { result: true as const, brief }) });
}

/**
 * Intent first (plan 2026-12-21, Task 8; one source for what the person said): the assumptions Start sends now, read from the
 * server's own list of what a reply assumes (`assumedPurposeAnswersOf`: the outcome question's assumed answer first, then the
 * sentence's, each once), so a person who changes nothing sends exactly what the server assumes for them. Left out: each one whose
 * question the person gave an answer that says something, and, while the box stands where the sentence was (`sentenceShown`
 * false), every one but the outcome question's (it binds the run whether or not the sentence shows). None with no AI reply.
 * Stage 1 repairs (Task 4b): `listsFor`, what the paths were asked for with (null: not asked yet). Questions may come after that; an
 * assumption then counts only when its question stands in those answers already, so one the paths were not written for goes only once
 * the person ticks it.
 */
export function assumedAnswersLeft(reply: AskClarifyResponse | null, goal: V4Goal, sentenceShown: boolean,
  listsFor?: Readonly<{ answers?: readonly PurposeAnswer[] | undefined }> | null): readonly PurposeAnswer[] {
  if (reply === null || reply.source !== "AI") return Object.freeze([]);
  const line = (text: string): string => oneLine(text).slice(0, WEB_CONTRACT_LIMITS.purposeLineMaxChars).trim();
  const answered = new Set(goal.answers.filter((given) => answerCounts(given)).map((given) => line(given.question)));
  const outcome = reply.outcome === undefined ? null : line(reply.outcome.text);
  const writtenFor = listsFor === undefined || listsFor === null ? null : new Set((listsFor.answers ?? []).map((given) => line(given.question)));
  return Object.freeze(assumedPurposeAnswersOf(reply).filter((answer) => !answered.has(answer.question)
    && (sentenceShown || answer.question === outcome) && (writtenFor === null || writtenFor.has(answer.question))));
}

/**
 * Start's lines with the unchanged assumptions after the person's own answers. `room` is how many more answers the ask may carry
 * (the contract's own room for answers always holds); the assumptions past it are left out, the first in the list kept. The lines
 * themselves when there is nothing to add. Intent first (Task 4): no plan caps the answers any more. Final review A7: no page caller
 * passes `room` today (Start sends every assumption the contract's room holds); it is kept because its unit test pins it.
 */
export function withAssumedAnswers(lines: PurposeLines | undefined, assumed: readonly PurposeAnswer[], room: number = Number.POSITIVE_INFINITY)
  : PurposeLines | undefined {
  const own = lines?.answers ?? [];
  const answered = new Set(own.map((answer) => answer.question));
  const fits = Math.max(0, Math.min(room, WEB_CONTRACT_LIMITS.clarifyAnswersGivenMax - own.length));
  const added = assumed.filter((answer) => !answered.has(answer.question)).slice(0, fits);
  return added.length === 0 ? lines : { ...lines, answers: [...own, ...added] };
}
