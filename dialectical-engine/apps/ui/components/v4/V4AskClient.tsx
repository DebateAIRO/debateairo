"use client";

import Link from "next/link";
import { useGo, markNavigationPending } from "@/lib/navigationPending";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  askQuestionMaxBytes, purposeAnswerSentence, purposeLinesAskForResult, SAVED_QUESTION_LIMITS, SavedQuestionDocSchema, savedQuestionOwnWords, WEB_CONTRACT_LIMITS, type AskClarifyEarlier, type AskClarifyResponse, type ClarifyQuestion, type PurposeAnswer, type PurposeLines,
  type QuestionLanguageOffer, type SavedQuestionDoc, type SavedQuestionRead, type SavedQuestionSummary, type TypicalShare
} from "@debateai/contract";
import { BetaNote } from "@/components/BetaNotice";
import { I, State, Tile } from "@/components/ui/kit";
import { ThreadsHost } from "@/components/ui/ThreadsCanvas";
import { alreadyWaitingShown, RoomNotice } from "@/components/billing/RoomNotice";
import { useQuestionLanguageChoice } from "@/components/QuestionLanguageChoice";
import { useQuestionRefusal } from "@/components/QuestionRefusal";
import { V4AskGate, type V4Session } from "@/components/v4/V4AskGate";
import { V4AskPlaceKept } from "@/components/v4/V4AskPlace";
import { V4MoneyLines } from "@/components/v4/V4MoneyLines";
import { V4Header } from "@/components/v4/V4Header";
import { V4LeaveQuestion } from "@/components/v4/V4LeaveQuestion";
import { V4LevelTabs } from "@/components/v4/V4LevelTabs";
import { V4LevelText } from "@/components/v4/V4LevelText";
import { unDot } from "./V4MapUndoNote";
import { V4PendingMap } from "@/components/v4/V4PendingMapLazy";
import { V4ReadSentence } from "@/components/v4/V4ReadSentence";
import { V4StartBar, type StartBarState } from "@/components/v4/V4StartBar";
import { V4StartImpact, type ImpactHold } from "@/components/v4/V4StartImpact";
import { V4AskQuestions, type SetAsideAnswer } from "@/components/v4/V4AskQuestions";
import { V4StartCard } from "@/components/v4/V4StartCard";
import { V4PathLinkPrompt } from "@/components/v4/V4PathPicker";
import { V4TickedPaths } from "@/components/v4/V4TickedPaths";
import { V4Steps } from "@/components/v4/V4Steps";
import { V4UndoNote } from "@/components/v4/V4UndoNote";
import { V4OneCompanyNotice } from "@/components/v4/V4OneCompanyNotice";
import { V4MapSeed } from "@/components/v4/V4MapSeed";
import { SHELF_MAX, useMapShelf, V4MapShelf } from "@/components/v4/V4MapShelf";
import { V4NotStarted, V4SavedDeleteNotes } from "@/components/v4/V4NotStarted";
import { V4TitleHead } from "@/components/v4/V4TitleFade";
import { contractClient } from "@/lib/contractClient";
import { same } from "@/lib/v4/same";
import { usePutAway } from "@/lib/v4/pageKept";
import { useSessionDoubt } from "@/lib/v4/sessionDoubt";
import { useOwnListNews } from "@/lib/v4/useOwnListNews";
import { focusIsLost } from "@/lib/focusGuard";
import type { AskRoom } from "@/lib/billing/room";
import { catalogLocale, isLocale, type LocaleCode } from "@/lib/i18n/locales";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { signInTripNotSent, type Carry } from "@/lib/signInTrip";
import { useSignInTrip } from "@/lib/useSignInTrip";
import { signInWasDeclinedSince, throughSignIn } from "@/lib/signInAgain";
import { signInHasEnded } from "@/lib/signInEnded";
import { currentReturnPath, signInHrefFor } from "@/lib/signInWayBack";
import { questionIdOf } from "@/lib/v4/beforeStartId";
import { openOnAskPlace } from "@/lib/v4/askPlace";
import { askHistoryOf, askStepOf, loadPage, namesAskWords, stepOneAddress, stepTwoAddress, takeQuestionOffAddress, withAskHistory, withoutAskHistory } from "@/lib/v4/askHistory";
import { onTabForgotten, tabKeptReady } from "@/lib/v4/tabKept";
import {
  answerCounts, answerSentenceOf, answersAcrossReadings, clarifyingQuestions, composeQuestion, GOAL_ANSWERS_MAX,
  goalChoiceCount, ownWords, purposeLinesOfGoal, sameAnswerWords
} from "@/lib/v4/askText";
import { CARRY_ON_BUILT } from "@/lib/v4/carryOn";
import { siteCountryOf, withSiteCountryFirst } from "@/lib/v4/clarifyPlace";
import { DIG_CANCELLED_SHOWN_MS } from "@/lib/v4/digUndo";
import { foldTransform, type FoldRect } from "@/lib/v4/foldMove";
import { buildV4PendingMap } from "@/lib/v4/mapModel";
import {
  limitLine, sharePermilleText, startOwnPercent, startPathsShare, startPathsShareLine, startShareLine, startsWaitLine, startTypicalShare,
  typicalShareLine, usedUpLine, type MoneyLine
} from "@/lib/v4/money";
import {
  PATH_PLAN_LIMITS, pathPlanEmptyJoined, pathPlanFromMenu, pathPlanFromPicks, pathPlanMembersKey, pathPlanOwnWords,
  pathPlanToWrite, type PathPlan
} from "@/lib/v4/pathPlan";
import {
  boxChanged, boxDropped, boxLine, boxOf, boxOwnWords, boxPlace, boxRekey, boxRemove, boxTyped, type QuestionBox
} from "@/lib/v4/questionBox";
import { assumedAnswersLeft, readParts, withAssumedAnswers, type ReadAbout } from "@/lib/v4/readRestatement";
import { isPersonalDetailsRefusal, personalDetailsAlternativeWords, personalDetailsLinesFor } from "@/lib/v4/personalDetailsRefusal";
import { keptOfSaved, savedDocOf, withoutPickUp } from "@/lib/v4/savedQuestion";
import { readyLineOf, shareMeterOf } from "@/lib/v4/shareMeter";
import { useSiteVersion } from "@/lib/v4/siteVersion";
import { handOffStart } from "@/lib/v4/startHandOff";
import {
  START_JOIN_WITHIN_MS, closedWords, keptLineOf, sameWords, startGoOnOf, startJoinable, startKeptOf, type V4StartKept, type V4StartReading, type V4StartTry
} from "@/lib/v4/startKept";
import { pendingPathsOf, START_UNDO_MS, type PendingStart } from "@/lib/v4/startUndo";
import {
  EMPTY_GOAL,
  READING_LEVELS,
  type DigMode,
  type ReadingLevel,
  type V4Goal,
  type V4GoalAnswer,
  type V4StartHandOver
} from "@/lib/v4/types";
import { useAskAgain } from "@/lib/v4/useAskAgain";
import { handOffContinue, sameStoppedWords } from "@/lib/v4/failedRun";
import type { OneCompanyAsk } from "@/lib/v4/oneCompany";
import { useAskClarify } from "@/lib/v4/useAskClarify";
import { useLeaveSiteGuard } from "@/lib/v4/useLeaveGuard";
import { useHoldNewVersion, useWordsKeptForNewVersion } from "@/lib/v3/newVersionLoad";
import { textsOf } from "@/lib/v3/underWay";
import { pageHalfText, savedQuestionGone, useSavedDeletes, useSavedQuestion, withQuestionBack } from "@/lib/v4/useSavedQuestion";
import { startListsAskAgain, startPathsMax, useStartPaths } from "@/lib/v4/useStartPaths";
import { useV4Ask, type V4AskOutcome } from "@/lib/v4/useV4Ask";

/*
 * V4 initial (spec "/v4 — D1 Ask + D2 How we read your question", row D decisions 5 and 10). D1: the question and,
 * once, the reading level. D2 (decision 29, dynamic): a small AI's clarifying questions, all optional, then EXACTLY the
 * text the AIs will get (composeQuestion), so nothing is hidden. The ask itself is V3's, through useV4Ask (consent, crisis help, room, question language).
 * Fix wave 1, Decision A: nothing is kept in this browser; the recent questions come from the account only. V4 start step, Task
 * 75d (owner, 5 Nov, second round): the level belongs to each question. Its choice always starts on Plain words; the account
 * remembers no level and the address names none ("Ask this again" starts on the failed debate's own level, read from the server).
 * V4 start step, Task 76 (spec 2026-11-03 §2 items 2-6; read-d3, chat-one-place-for-answers, chat-start-waits-for-paths,
 * owner answers Q4, Q8, Q9, Q10; 4 Nov night ask-f3, ask-f13, read-f3, read-f5, read-f8, read-f17): step 2's answers live in
 * the question box (a tap places its sentence, typing over it unticks it), so there is no "We'll ask the AIs:" box and no
 * "what matters most" box; the card "What we'll look into" sits under the questions; Start waits for the paths and sends
 * what the box says with the check of Next; the refusal and language screens of Next lead back with "Edit my question".
 * Start and both "Just answer it" wait out the Undo window in the site's one Undo note before anything is sent. The map
 * shows at once (the question and the paths being sent, the note under the question) while step 2 (or step 1) stays in
 * memory as it was; the card folds into the map's first card, and back on Undo. A declined consent or a plan still unknown
 * at the press leaves nothing waiting.
 * V4 start step, Task 76c (read-f2, choose-f2, choose-f21, ask-f12; owner answers Q2 A, Q3 A): step 2 has its own entry in
 * this tab's history (lib/v4/askHistory.ts: the words, never in the address). Back goes to step 1 with the words and keeps
 * the paths (a menu or sheet open closes first, and a path being linked is let go first); during Start's Undo window Back is an Undo, and from the send it is held; a
 * reload brings the words back and calls no AI; the page asks before leaving only when something would be lost; after the
 * send the entry is the started question's, which says so when it is opened again.
 * V4 start step, Task 76h (ask-d3, read-f5, read-f8, read-f15, read-f23): step 2's clarifying questions are V4AskQuestions'
 * (one status line whose words change, held rows while they are read, their arrival, the slow-wait lines, Free's cap line).
 * V4 start step, Task 76d (owner answers Q4, Q5; read-d3, read-f22, r2-5): with version 2 of the clarifying call (sealed only
 * through Task 92), an offered answer's sentence in the box is the small AI's own, "What do you care about most?" comes last and
 * is answered like any other (one of Free's 3), and the site's country comes first among the place question's answers, never
 * ticked. A version 1 reply reads as before: no care question, today's pairs.
 * V4 start step, Task 76g (read-f1, owner "All in this build", 4 Nov night; read-d3): a new reading keeps the person's answers
 * where it can. At Next with new words the box shows their sentences at once and the clarifying call is told the earlier
 * questions and answers. When it lands, an answer it offers again sits under its new question with its sentence untouched, a
 * typed answer keeps its own question's words, and one it no longer offers is set aside where its question was, until "Put it
 * back"; a reading that brings nothing back keeps the earlier questions and answers exactly as they were.
 * When the site is updated while the page is open, the page loads the
 * new version by itself (lib/v3/newVersionLoad.ts): on step 2 once the account keeps every word on it, on step 1 never while a
 * question is typed. Step 1 sends nothing until Next. Step 2 is never written into the tab's history: the account keeps it
 * (Task 76f), and the page's restore (restoreStepTwo) opens it exactly as kept, with no clarifying call, no lists and no merge,
 * its questions drawn at once, and the room read fresh (fewer paths allowed now: combine or remove first).
 * V4 start step, Task 76f (owner cards "When saved", "How long", "Where shown"; answers Q1, Q2, Q3, Q8, S1 A, S2 A, S3 A; saved-
 * questions spec 2026-11-04): once the check passes after Next, the account keeps step 2 by itself (useSavedQuestion; its id in
 * step 2's history entry, never in the address); Start names it and removes it; "Not started yet" on step 1 lists the newest 5
 * with Pick up and Delete (the shared Undo window); Pick up and a reload on step 2 reopen it through the restore with no AI
 * call; the page asks before leaving only while the latest change is not saved.
 * Design Document v2 (16b), "How we read your question": when the clarifying reply says the question back in one sentence
 * (`restatement`), step 2 shows the person's question as its heading (with "Edit my question" in Back's place) and that sentence
 * in the card, where the box was (V4ReadSentence, lib/v4/readRestatement.ts); its stretches lead to their questions, and the
 * answers the AI assumed are drawn as assumptions. "Use my words instead" shows the box, which also comes by itself whenever it
 * has something to say. It is a view only: the box, the answers and what Start sends are exactly as before, and without such a
 * reply step 2 is drawn as it always was.
 */

/** The API's own floor for a question is a few words; Start waits for it (spec: "under 7 characters"). */
const QUESTION_MIN = 7;

/** Owner N6b (2026-10-29): what each level shows, in plain words (the earlier example sentences are gone). */
const SHOWS_KEYS: Readonly<Record<ReadingLevel, string>> = Object.freeze({
  plain: "v4.ask.levelShows.plain",
  background: "v4.ask.levelShows.background",
  expert: "v4.ask.levelShows.expert"
});

type Step = "ask" | "read";
/**
 * V4 start step, Task 70b (read-f13, ask-f9): Next's own press. CONSENT while the one-time consent window is open (Next
 * busy, still reading "Next"), READING for the moment after its yes ("Reading…"), then step 2; a press meanwhile does nothing.
 */
type NextPress = "IDLE" | "CONSENT" | "READING";

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** useLayoutEffect in the browser (no frame at the old height), useEffect on the server (which has no layout). */
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Input types that take no typed words (a phone shows no keyboard for them). */
const NOT_TEXT_ENTRY = new Set(["checkbox", "radio", "button", "submit", "reset", "image", "file", "range", "color", "hidden"]);

/**
 * read-f9 with keyboard audit round 4 (A6): focus that types words, so the pinned bar steps into the page: a textarea or a text
 * input, never a check box or a radio button, and never anything inside the bar itself (it would un-pin under the focused box).
 */
function typesWords(target: EventTarget): boolean {
  if (!(target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement)) return false;
  if (target instanceof HTMLInputElement && NOT_TEXT_ENTRY.has(target.type)) return false;
  return target.closest(".a4StartBar") === null;
}

/** V4 start step, Task 75b (ask-d2 A): a phone's width, where step 1's Next sits in the bottom bar (the card's 600 px rule). */
const NARROW_QUERY = "(max-width: 600px)";

/** True on a phone's width (read once mounted, and again when it changes; the server render and jsdom assume a computer). */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia(NARROW_QUERY);
    const update = (): void => setNarrow(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);
  return narrow;
}

/** The question box's least height, in lines. */
const BOX_LINES = 3;
/** About how many characters a line of the question box holds at its widest (on a computer). */
const BOX_LINE_CHARACTERS = 72;

/**
 * The lines the words the page opens with need, for a browser where the stylesheet cannot make the box as tall as its words (no
 * `field-sizing`): its first paint comes before any script, so the server's HTML says how tall to draw the box. Counted for the widest
 * box, so on a narrower one the script below only ever adds to it. Where `field-sizing` works, `rows` counts for nothing.
 */
function boxRows(words: string): number {
  return Math.max(BOX_LINES, words.split("\n").reduce((lines, line) => lines + Math.max(1, Math.ceil(line.length / BOX_LINE_CHARACTERS)), 0));
}

/**
 * ask-f19: the question box grows with the words, from 3 lines up; no drag handle. The stylesheet does it where it can
 * (`field-sizing` on .a4AskFieldGrow), from the first paint. Elsewhere the height set here follows the words' own height, borders
 * included.
 */
function growToWords(field: HTMLTextAreaElement | null): void {
  if (field === null || (typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content") === true)) return;
  // The words are measured from the least height, never from the first paint's count of lines.
  field.rows = BOX_LINES;
  field.style.height = "auto";
  const borders = field.offsetHeight - field.clientHeight;
  field.style.height = `${field.scrollHeight + Math.max(0, borders)}px`;
}

/**
 * Task 76 (spec §2 item 6, chat-start-waits-for-paths): the card's waiting phases, while Start waits for the paths. Intent first
 * (Task 7): CHECKED too, the check passed and no list asked yet ("Show me the paths"). What Start reads meanwhile is `barShows`.
 */
const PATHS_COMING_PHASES: ReadonlySet<string> = new Set(["CHECKING", "LANGUAGE_CHOICE", "CHECKED", "READING", "MERGING"]);
/** Of those, the ones in which paths are coming only when somebody has asked for them: the question alone is being checked. */
const BEFORE_LISTS_PHASES: ReadonlySet<string> = new Set(["CHECKING", "LANGUAGE_CHOICE", "CHECKED"]);
/** Task 76 (read-d3 B): the fly-in falls back to the 1-second highlight of the box with less motion or no animation API. */
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const BOX_HIGHLIGHT_MS = 1_000;
/** The fly-in's own token (app/design/base.css `--v4-move-fly`), read from the page; this when the page names none. */
const FLY_IN_FALLBACK_MS = 250;

/**
 * Task 76 (read-d3): one answer as the sentence the box holds and the AIs read (today's pair, "Which region? The north."); null for
 * an "Other…" left blank. Task 76d (owner answer Q5): an offered answer of a question on the page reads as the small AI's own
 * sentence when it wrote one (answerSentenceOf); a typed answer keeps the pair.
 */
function answerSentence(given: V4GoalAnswer, questions: readonly ClarifyQuestion[]): string | null {
  const sent = purposeLinesOfGoal({ answers: [given], matters: "" })?.answers?.[0];
  if (sent === undefined) return null;
  const question = questions.find((shown) => shown.text === given.question);
  return question === undefined ? purposeAnswerSentence(sent) : answerSentenceOf(question, given);
}

/**
 * Task 76g (read-f1, read-d3): a kept answer's sentence as it stood in the box, by the question the answer now sits under. It
 * holds while that answer stays the same, so a new reading's question (or its own sentence for the answer) never rewrites it.
 */
type HeldSentence = Readonly<{ answer: string; other: boolean; text: string }>;
const NO_HELD: ReadonlyMap<string, HeldSentence> = new Map();
/** Intent first (Task 7): no answer to send with the lists. */
const NO_ANSWERS: readonly PurposeAnswer[] = Object.freeze([]);

/** Task 76g: the held sentences without these questions' (an answer the person changed, or whose sentence they typed over). */
function withoutHeld(held: ReadonlyMap<string, HeldSentence>, keys: readonly string[]): ReadonlyMap<string, HeldSentence> {
  const next = new Map(held);
  for (const key of keys) next.delete(key);
  return next;
}

/** Task 76g: an answer's sentence in the box: the one held for it while it is the same answer, else answerSentence. */
function sentenceIn(given: V4GoalAnswer, questions: readonly ClarifyQuestion[], held: ReadonlyMap<string, HeldSentence>): string | null {
  const kept = held.get(given.question);
  if (kept !== undefined && kept.answer === given.answer && kept.other === given.other) return kept.text;
  return answerSentence(given, questions);
}

/**
 * Task 76e: a kept step 2's sentences as its box holds them, held for their answers, so the box comes back exactly as kept
 * (never rewritten from the questions it is shown with).
 */
function heldOfKept(box: QuestionBox, goal: V4Goal): ReadonlyMap<string, HeldSentence> {
  const held = new Map<string, HeldSentence>();
  for (const given of goal.answers) {
    const placed = box.placed.find((sentence) => sentence.key === given.question);
    if (placed !== undefined) held.set(given.question, { answer: given.answer, other: given.other, text: placed.text });
  }
  return held;
}

/**
 * Intent first (plan 2026-12-21, Task 4): an answer as the page keeps it under `question`. Under the outcome question ("What should
 * the answer give you?", the one question with a brief per answer) an offered answer whose brief is not null is marked `result` with
 * that brief, and a typed "Other…" answer is marked `result` (its words are its brief when it is sent, purposeLinesOfGoal); any other
 * answer carries no mark.
 */
function withOutcomeMarks(question: ClarifyQuestion, given: V4GoalAnswer): V4GoalAnswer {
  const { result: _result, brief: _brief, ...plain } = given;
  const briefs: unknown = "briefs" in question ? question.briefs : undefined;
  if (!Array.isArray(briefs) || briefs.length !== question.answers.length) return plain;
  if (given.other) return { ...plain, result: true };
  const brief: unknown = briefs[question.answers.indexOf(given.answer)];
  return typeof brief === "string" ? { ...plain, result: true, brief } : plain;
}

/**
 * Intent first (Task 4): a question as the next new line's call is told it (`AskClarifyEarlierSchema` takes the plain question
 * shape): the outcome question goes without its briefs and its assumed answer; every other question as it is.
 */
function askedAsPlain(question: ClarifyQuestion): ClarifyQuestion {
  return { text: question.text, answers: question.answers, ...(question.sentences === undefined ? {} : { sentences: question.sentences }),
    ...(question.about_place === undefined ? {} : { about_place: question.about_place }) };
}

/** The box with the question in the capitals the person typed it in now, while the box still holds it as `from`: typing it again never undoes them. */
function inTheirCapitals(box: QuestionBox, from: string, typed: string): QuestionBox {
  const bare = box.placed.reduce((emptied, placed) => boxRemove(emptied, placed.key), box);
  return sameWords(from) !== sameWords(typed) && sameWords(ownWords(boxLine(bare))) === sameWords(from) ? boxOwnWords(box, typed) : box;
}

/** How long Next looks for the same question among the kept ones before it reads the words as new ones. */
const KEPT_LOOK_MS = 5_000;
/** Task 76e: a kept step 2 whose questions had not come yet opens with none, and asks for none. */
const NO_CLARIFY: AskClarifyResponse = Object.freeze({ source: "NONE" });

/** Task 76f (saved-questions spec §3.3): a reading that was never checked (not offered, switched off, quota used up) is never saved. */
const UNCHECKED_REASONS: ReadonlySet<string> = new Set(["NOT_ASKED", "OFF", "POOL_EMPTY"]);

/**
 * Task 76g (read-f1): step 2's questions as shown, kept apart from the clarifying hook's reply so a new reading can keep them.
 * `line`: the line whose reading they are (null: none yet); `earlier`: that reply's own questions (the AI's, the purpose and the
 * care question), as the next new line's call is told them; `questions`: the same with the site's country added; `kept`: blocks kept
 * under their own question's words after them (a typed answer, an answer put back); `setAside`: the answers set aside; `quiet`: the
 * last reading brought nothing back and these are the earlier questions, as they were; `seen`: the reply last taken in.
 */
type ShownQuestions = Readonly<{
  line: string | null;
  earlier: readonly ClarifyQuestion[];
  questions: readonly ClarifyQuestion[];
  kept: readonly ClarifyQuestion[];
  setAside: readonly SetAsideAnswer[];
  quiet: boolean;
  seen: Readonly<{ reply: AskClarifyResponse; line: string }> | null;
}>;
const NOTHING_SHOWN: ShownQuestions = Object.freeze({ line: null, earlier: [], questions: [], kept: [], setAside: [], quiet: false, seen: null });

/**
 * Task 76g: several keys moved at once (a new reading's kept answers). Each goes through a key of its own first, so a key that
 * another answer is leaving is never placed twice on the way.
 */
function boxRekeyAll(box: QuestionBox, moves: readonly Readonly<{ from: string; to: string }>[]): QuestionBox {
  const passing = (at: number): string => `\u0000read-f1:${at}`;
  const halfway = moves.reduce((held, move, at) => boxRekey(held, move.from, passing(at)), box);
  return moves.reduce((held, move, at) => boxRekey(held, passing(at), move.to), halfway);
}

/**
 * Task 76 (read-d3): the box holds one sentence for each answer sent (`goal`, Free's cap applied), in the order the questions
 * show, and no other placed sentence; what the person typed is never touched. An answer whose sentence was typed over is
 * unticked where the typing happens, so it is not placed again here. Task 76g: a kept answer's held sentence stays as it was.
 */
function boxWithAnswers(box: QuestionBox, goal: V4Goal, questions: readonly ClarifyQuestion[], held: ReadonlyMap<string, HeldSentence>): QuestionBox {
  const order = questions.map((shown) => shown.text);
  const wanted = new Map<string, string>();
  for (const given of goal.answers) {
    const sentence = sentenceIn(given, questions, held);
    if (sentence !== null) wanted.set(given.question, sentence);
  }
  let next = box;
  for (const placed of box.placed) if (!wanted.has(placed.key)) next = boxRemove(next, placed.key);
  for (const [key, text] of wanted) {
    if (next.placed.find((placed) => placed.key === key)?.text !== text) next = boxPlace(next, { key, text }, order);
  }
  return next;
}

function lessMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/** The fly-in's length in milliseconds, from the page's own move token (0.01ms under reduced motion). */
function flyInMs(from: Element): number {
  const token = getComputedStyle(from).getPropertyValue("--v4-move-fly").trim();
  const parsed = /^(\d+(?:\.\d+)?)(ms|s)$/u.exec(token);
  if (parsed === null) return FLY_IN_FALLBACK_MS;
  return Number(parsed[1]) * (parsed[2] === "s" ? 1_000 : 1);
}

/**
 * Task 76 (read-d3 B, the "fly-in" move): a copy of the tapped answer travels from its button into the question box, then
 * goes. False when it cannot move (less motion asked, no animation API, no box): the page then highlights the box instead.
 */
function flyAnswer(from: HTMLElement, to: HTMLElement | null, text: string): boolean {
  if (to === null || lessMotion() || typeof from.animate !== "function") return false;
  const start = from.getBoundingClientRect();
  const end = to.getBoundingClientRect();
  const copy = document.createElement("span");
  copy.textContent = text;
  copy.className = "ap-pill on";
  copy.setAttribute("aria-hidden", "true");
  Object.assign(copy.style, { position: "fixed", left: `${start.left}px`, top: `${start.top}px`, margin: "0", pointerEvents: "none", zIndex: "40" });
  // Inside the V4 root, so the copy takes the answer pill's look.
  (from.closest(".v4Root") ?? document.body).append(copy);
  const animation = copy.animate([
    { transform: "translate(0, 0)", opacity: 1 },
    { transform: `translate(${end.left + 12 - start.left}px, ${end.bottom - 24 - start.top}px)`, opacity: 0.3 }
  ], { duration: flyInMs(from), easing: "cubic-bezier(.2, .7, .2, 1)" });
  const done = (): void => copy.remove();
  animation.onfinish = done;
  animation.oncancel = done;
  return true;
}

/** Which press waits out its Undo window: step 2's Start or its "Just answer it", or step 1's "Just answer it". */
type StartPress = "start" | "just" | "quick";

/**
 * A press waiting out its Undo window while the map shows. What is sent is kept from the press
 * (step 2 is not drawn meanwhile, so none of it can change); the hand-over is taken at the send (rule 5), so a combine that
 * lands meanwhile still goes with it.
 */
type PendingSend = PendingStart & Readonly<{
  press: StartPress;
  /** The line sent, and the line a rewrite accepted on its way would stand for (ASK-5). */
  line: string;
  basis: string;
  purposeLines: PurposeLines | undefined;
  /** Step 2 with the start step: the hand-over is taken at the send. False: the line alone (step 1, or no start step). */
  handsOver: boolean;
  /** "Just answer it" at READY: the menu's top paths, which the map draws (Start draws the plan as it stands). */
  topPaths: PathPlan | null;
  /** The share the note names (the bar's on step 2, step 1's own on step 1); null: none. */
  share: MoneyLine | null;
  /** Whether the notice that a Free debate is public was on the page at the press: only then does the ask say so. */
  noticeShown: boolean;
}>;

/**
 * A Start the server held because only one company's AIs can be reached (nothing started, nothing used): the ask as it was sent, the press
 * it came from and its hand-over, and the paths the map drew, so "Start with one company" sends that same ask and the map gets the same
 * paths.
 */
type HeldOneCompany = Readonly<{
  ask: OneCompanyAsk; sending: PendingSend; handOver: V4StartHandOver | undefined; paths: ReturnType<typeof pendingPathsOf>;
}>;

/** A press before Start that waits for the server: Next, Pick up, the paths (for "Just answer it" too: `justPaths`), or the paths once more. */
type ReadPress = "next" | "pickUp" | "paths" | "justPaths" | "pathsAgain";
/**
 * What a press on its way needs to be made again after a sign-in took the tab away: the step's own document, as the account keeps it, where
 * there is one. `savedId`: the kept question it belongs to, or for Pick up the one to pick up. `noticeShown`: whether the notice that a Free
 * debate is public was on the page when the person pressed; the press made again says that, not what the page shows by then.
 */
type StartAside = Readonly<{
  press: StartPress | ReadPress; words: string; level: ReadingLevel; savedId: string | null; doc: SavedQuestionDoc | null; noticeShown: boolean;
}>;
/** How long the page back from that sign-in may take until the button can be pressed. */
const PRESSED_AGAIN_WITHIN_MS = 20_000;

/** Finding 22 (design C): no depth's room read yet. */
const NO_DEPTH_ROOMS: Readonly<{ quick: AskRoom | null; thorough: AskRoom | null }> = Object.freeze({ quick: null, thorough: null });

/** How long the plan may be read before Next and "Just answer it" say "Getting ready…" in place of their own words. */
const GETTING_READY_AFTER_MS = 1000;
/** Stand-ins for the room kept before the first read: three widths for the held meter's key, and a share of one digit and one decimal. */
const HELD_WIDTHS: readonly number[] = Object.freeze([3, 5, 7]);
const HELD_SHARE_PERMILLE = 12;
/** How a held place is drawn: its room only, nothing seen and nothing read out. */
const HELD = Object.freeze({ "aria-hidden": "true" as const, style: Object.freeze({ visibility: "hidden" as const }) });

/** read-f3: a room read names the plan Free (an internal grant names none: its plan is null). */
function roomIsFree(room: AskRoom): boolean {
  return room.plan_id === "FREE";
}

/**
 * Task 76 (choose-f14): step 1's share, the share of the room's default width (Free: at most 3 paths); a room with no start
 * step keeps the room read's own share. Null without either.
 */
function stepOnePercentOf(room: AskRoom | null, free: boolean): number | null {
  const step = room?.start_step ?? null;
  const width = step === null ? null : free ? Math.min(step.widths.default, PATH_PLAN_LIMITS.freePathsMax) : step.widths.default;
  return (width === null ? null : startPathsShare(step, width)) ?? startOwnPercent(room);
}

/** Step 1's typical share: of the same width as `stepOnePercentOf`'s, else the room read's own; null when the server sent none. */
function stepOneTypicalOf(room: AskRoom | null, free: boolean): TypicalShare | null {
  const step = room?.start_step ?? null;
  const width = step === null ? null : free ? Math.min(step.widths.default, PATH_PLAN_LIMITS.freePathsMax) : step.widths.default;
  return startTypicalShare(room, width);
}

function rectOf(element: Element | null | undefined): FoldRect | null {
  if (element === null || element === undefined) return null;
  const box = element.getBoundingClientRect();
  return { left: box.left, top: box.top, width: box.width, height: box.height };
}

/** The next frame (a timer of one frame where the browser has no frames, as in a test page). */
function nextFrame(run: () => void): void {
  if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(() => run());
  else setTimeout(run, 16);
}

/** Focus a field once a closing screen has handed focus back (two frames: the screen's own hand-back comes first). */
function focusAfterScreen(field: Readonly<{ current: HTMLElement | null }>): void {
  nextFrame(() => nextFrame(() => field.current?.focus()));
}

/**
 * Task 76b (choose-f19, "the fold"): `target` starts where `from` was (one transform from the top left, no transition), then
 * on the next frame goes to its place under the fold's own token (`.v4FoldMoving`). False when nothing moved (no size to
 * fold from or to); with less motion the caller highlights instead.
 */
function foldFrom(target: HTMLElement, from: FoldRect | null): boolean {
  const to = rectOf(target);
  const transform = from === null || to === null ? "none" : foldTransform(from, to);
  if (transform === "none") return false;
  target.classList.remove("v4FoldMoving");
  target.style.transformOrigin = "0 0";
  target.style.transform = transform;
  // The browser takes the starting place before the move begins (a style read), so the next frame's change is a transition.
  void target.offsetHeight;
  nextFrame(() => {
    target.classList.add("v4FoldMoving");
    target.style.transform = "none";
  });
  return true;
}

/**
 * Decision 13: the Free notice, as the design draws it (10-ask.js AskFirstVisit, kit.note "tell"): its first sentence set in
 * bold, the rest under it. One catalogue sentence pair, split at its first sentence's end; a language that ends no sentence
 * there keeps it whole as the bold line.
 */
function FreeNotice({ words }: Readonly<{ words: string }>) {
  const id = useId();
  const cut = /^(.+?[.!?\u3002\uFF01\uFF1F\u06D4\u0964])(\s*)(\S.*)$/su.exec(words);
  // The space between the sentences stays in the text (a reader that joins the lines hears the words as written); between
  // two blocks it draws nothing.
  return (
    <div className="note tell a4AskPublicNotice" role="note" tabIndex={-1} aria-labelledby={cut === null ? `${id}-1` : `${id}-1 ${id}-2`}>
      <I.info />
      <div>
        <p id={`${id}-1`} className="b">{cut === null ? words : cut[1]}</p>
        {cut === null ? null : <>{cut[2]}<p id={`${id}-2`} className="t2">{cut[3]}</p></>}
      </div>
    </div>
  );
}

/** The ticked paths as the person chose them, for telling whether they changed them: words an AI writes for linked paths are no change. */
const chosenPathsOf = (plan: PathPlan | null): string => JSON.stringify((plan?.paths ?? []).map((path) =>
  [path.key, pathPlanMembersKey(path), ...(path.wording === "PERSON" ? [path.title, path.question] : [])]));

export function V4AskClient({
  catalog,
  homeCatalog,
  newDebateCatalog,
  billingCatalog,
  locale,
  crisisCountryHint,
  initialQuestion,
  againRunId = null,
  pickUpId = null,
  kept = null,
  sessionHint
}: Readonly<{
  catalog: MessageCatalog;
  homeCatalog: MessageCatalog;
  newDebateCatalog: MessageCatalog;
  billingCatalog: MessageCatalog;
  locale: string;
  crisisCountryHint: string | null;
  initialQuestion: string;
  /**
   * What the server saw of the session as it drew the page: a session cookie of the right shape ("IN") or none ("OUT"), as the
   * top bar is told (app/layout.tsx). It only picks which late parts the first paint keeps room for, so they land where they
   * will stand (a stranger's lines at once; for a signed-in person the room of theirs). The page's own session read still decides
   * everything a press does. Absent: the page holds what it always held until that read answers.
   */
  sessionHint?: "IN" | "OUT";
  /**
   * The level the address carried (`?level=`), or null. V4 start step, Task 75d (owner, 5 Nov): no longer read; the level choice
   * always starts on Plain words.
   */
  initialLevel?: ReadingLevel | null;
  /** Owner review 3 Nov (wait-f11): "Ask this again" names the debate (`?again=`) whose question fills the box; null: none. */
  againRunId?: string | null;
  /**
   * "My questions" (Design Document v2, 18b) hands a saved question over by the address (`?pickup=`): the page picks it up
   * once, as its own Pick up would, and takes the id out of the address. Absent or null: none.
   */
  pickUpId?: string | null;
  /**
   * V4 start step, Task 76e: step 2 as kept, opened at once by the page's restore (the same restore Task 76f calls with the
   * account's copy on Pick up and on a reload); one the page cannot read is ignored. Absent or null: the page opens as Task 76c says.
   */
  kept?: V4StartKept | null;
}>) {
  // The question the page was opened with is its first person's: once they are gone, no page that starts afresh fills it in again, and the
  // address does not say it either.
  const [openedWith, setOpenedWith] = useState(initialQuestion);
  // So is the server's word about the session: it was about the person the page was drawn for.
  const [hint, setHint] = useState<"IN" | "OUT" | null>(sessionHint ?? null);
  useEffect(() => onTabForgotten(() => {
    setOpenedWith("");
    takeQuestionOffAddress("");
    setHint(null);
  }), []);
  // ask-d1 D / ask-f16: the real page from the first frame, signed in or not; the session is learnt beside it (V4AskGate).
  // The accept screen reads newDebate.* keys, as on /new.
  return (<>
    <V4AskPlaceKept asked={initialQuestion} />
    <V4AskGate catalog={newDebateCatalog} locale={locale}>{(session, sessionRefused) => (
      <V4AskForm
        catalog={catalog}
        homeCatalog={homeCatalog}
        newDebateCatalog={newDebateCatalog}
        billingCatalog={billingCatalog}
        locale={locale}
        crisisCountryHint={crisisCountryHint}
        initialQuestion={openedWith}
        session={session}
        sessionRefused={sessionRefused}
        hint={hint}
        againRunId={againRunId}
        pickUpId={pickUpId}
        kept={kept}
      />
    )}</V4AskGate>
  </>);
}

function V4AskForm({
  catalog,
  homeCatalog,
  newDebateCatalog,
  billingCatalog,
  locale,
  crisisCountryHint,
  initialQuestion,
  session,
  sessionRefused,
  hint,
  againRunId,
  pickUpId,
  kept: keptAtOpen
}: Readonly<{
  catalog: MessageCatalog;
  homeCatalog: MessageCatalog;
  newDebateCatalog: MessageCatalog;
  billingCatalog: MessageCatalog;
  locale: string;
  crisisCountryHint: string | null;
  initialQuestion: string;
  /** Whether the visitor is signed in (CHECKING until the session read answers). */
  session: V4Session;
  /** The API itself said there is no session (never true while the session read only failed). */
  sessionRefused: boolean;
  /** What the server saw of the session as it drew the page (V4AskClient's `sessionHint`); null: not told. */
  hint: "IN" | "OUT" | null;
  /** Owner review 3 Nov (wait-f11): the debate whose question fills the box (`?again=`); null: none. */
  againRunId: string | null;
  /** The saved question "My questions" handed over by the address (`?pickup=`); null: none. */
  pickUpId: string | null;
  /** Task 76e: step 2 as kept, restored when the page opens; null: none. */
  kept: V4StartKept | null;
}>) {
  // The map opens as the page's own navigation, so the top bar's sign shows while it is on its way.
  const go = useGo();
  // V4 start step, Task 75d (owner, 5 Nov, second round): the level belongs to this question. Its choice always starts on Plain
  // words (the D1 prototype's), for every question and every visit: the account remembers no level and the address names none.
  // A chip changes it (so every sample can be compared, UI-2/TIME-4); "Ask this again" starts it on the failed debate's own level.
  const [level, setLevel] = useState<ReadingLevel>("plain");
  /** Set once the person picks a level here: the failed debate's level, read late, never overrides their pick. */
  const levelPicked = useRef(false);
  const pickLevel = (next: ReadingLevel): void => {
    levelPicked.current = true;
    setLevel(next);
  };
  const [step, setStep] = useState<Step>("ask");
  const [question, setQuestion] = useState(initialQuestion);
  // The box's height before any script has run (a long question in the address). It stays as it was first drawn: growToWords takes over.
  const [firstRows] = useState(() => boxRows(initialQuestion));
  const [goal, setGoal] = useState<V4Goal>(EMPTY_GOAL);
  const [mode, setMode] = useState<DigMode>("quick");
  const [refusal, setRefusal] = useState<string | null>(null);
  // The one-company notice, while it shows (the held Start), and whether its "Start with one company" is being sent.
  const [oneCompany, setOneCompany] = useState<HeldOneCompany | null>(null);
  const [oneCompanyBusy, setOneCompanyBusy] = useState(false);
  // The press waiting out its Undo window (the map shows meanwhile), as a ref too for its timer
  // and Undo; its note's phase: COUNTING (Undo still there), SENDING, or WRITING (the hand-over waits for a path being written).
  const [pending, setPendingState] = useState<PendingSend | null>(null);
  const pendingRef = useRef<PendingSend | null>(null);
  const setPending = useCallback((next: PendingSend | null) => {
    pendingRef.current = next;
    setPendingState(next);
  }, []);
  const [pendingPhase, setPendingPhase] = useState<"COUNTING" | "SENDING" | "WRITING">("COUNTING");
  const pendingSent = useRef(false);
  // Task 76b (read-f3): which press waits for one more read of a plan still unknown ("Checking your plan…"); then, when that
  // read failed too, its one line. ask-f8: which step-2 press a declined consent stopped. Answer Q13: "Cancelled." shows.
  const [checkingPlan, setCheckingPlan] = useState<StartPress | null>(null);
  const [planUnknown, setPlanUnknown] = useState(false);
  // A press on this step was dropped: the person changed something while their plan was read for it.
  const [changedAtCheck, setChangedAtCheck] = useState<typeof step | null>(null);
  const changedLine = useRef<HTMLParagraphElement>(null);
  const [declinedAtStart, setDeclinedAtStart] = useState<"PERSON" | "AIS" | null>(null);
  const [undone, setUndone] = useState(false);
  const undoneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // choose-f19: the fold to play once the switch is drawn (where the moving card starts), and the press whose button takes
  // focus once step 2 (or step 1) is back.
  const foldPlan = useRef<Readonly<{ from: FoldRect | null }> | null>(null);
  const focusAfter = useRef<StartPress | null>(null);
  const foldFlashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (undoneTimer.current !== null) clearTimeout(undoneTimer.current);
    if (foldFlashTimer.current !== null) clearTimeout(foldFlashTimer.current);
  }, []);
  const pendingBox = useRef<HTMLDivElement>(null);
  const stepOne = useRef<HTMLDivElement>(null);
  const stepOneQuestion = useRef<HTMLDivElement>(null);
  // ASK-5: a rewrite the person accepted in the language pop-up, kept for the next Start while the text it replaced
  // (`basis`) is still what would be sent.
  const [accepted, setAccepted] = useState<Readonly<{ basis: string; text: string }> | null>(null);
  const readHeading = useRef<HTMLHeadingElement>(null);
  const questionField = useRef<HTMLTextAreaElement>(null);
  const shownStep = useRef<Step>(step);
  const ids = useId();
  // ask-d5 B: "My questions" (the owner's third round, 5 Nov), read once the person is known to be signed in.
  const shelf = useMapShelf({ enabled: session === "IN", want: SHELF_MAX, catalog });
  // Owner review 3 Nov (wait-f11): "Ask this again" fills the box with the earlier question, read back from the server, as
  // long as the person has not started typing; nothing starts by itself. Read once the person is known to be signed in.
  // Task 75d: with the failed debate's own level, unless the person picked one meanwhile.
  const again = useAskAgain(session === "IN" ? againRunId : null, catalog);
  const againQuestion = again?.question ?? null;
  useEffect(() => {
    if (againQuestion === null) return;
    setQuestion((current) => (current === initialQuestion ? againQuestion : current));
  }, [againQuestion, initialQuestion]);
  const againLevel = again?.level ?? null;
  useEffect(() => {
    if (againLevel !== null && !levelPicked.current) setLevel(againLevel);
  }, [againLevel]);
  // journey-d4 A: before Next, the browser's own "Leave site?" protects typed words (a reload or a closed tab); words a
  // reload brings back by themselves (from the address, or "Ask this again" from the server) are not at risk. Task 76c
  // (ask-f12): nor are the words this tab's history entry holds (a reload brings them back too). The guard itself is below,
  // with step 2's part.
  const filledByItself = againQuestion ?? initialQuestion;

  // The end game, stage 1: whether Start's lines ask for a thing (set below, once the answers and the assumed ones are known), so the
  // share shown before Start counts the calls that give it. Step 1's "Just answer it" is sent before any answer: never there.
  const [linesAskForThing, setLinesAskForThing] = useState(false);
  const ask = useV4Ask({
    catalog,
    homeCatalog,
    newDebateCatalog,
    locale,
    crisisCountryHint,
    // ASK-8: on D1 the only ask is "Just answer it" (quick), so its room notice describes a quick ask.
    mode: step === "ask" ? "quick" : mode,
    readingLevel: level,
    // V4 start step, Task 70b (ask-f8): a declined consent's line sits right under Next, never at the page's bottom.
    showDeclinedLine: false,
    // Once the API has said there is no session, a room read could only be refused. While the session is still checked,
    // or when its read merely failed (the person may be signed in), the room is read as always.
    roomReads: !(session === "OUT" && sessionRefused),
    // Finding 22 (design C): the other depth's room too, for the one meter's ring (never on Free, a team grant or a dig).
    otherDepthRoom: true,
    wantsThing: step !== "ask" && linesAskForThing,
    // A wording the check offered at Start instead of a question that would be public: it replaces the person's own words where they
    // typed them (step 2's box, keeping the answers' sentences under them; or step 1's question), and the cursor goes there.
    onAlternative: (text) => { putAlternative(text); }
  });
  // The room read again while the page is open (every 5 minutes, on focus and on becoming visible: refreshRoom); its latest room is the start step's, so new widths reach the card.
  // Any other read that failed (`roomBeforeLines`: the depth, the level or Start's lines changed) takes the card away no more than one of its own.
  const site = useSiteVersion({ room: ask.room ?? ask.roomBeforeLines ?? null, refresh: ask.refreshRoom });
  // Finding 22 (design C): each depth's room at this level as last read under its own query (none read yet: neither).
  const depthRooms = ask.depthRooms ?? NO_DEPTH_ROOMS;
  // The one meter's scale, kept for the page (shareMeter.ts): set by the first read, moved out only by a read past it; a plan change
  // (Free and paid count different windows) starts again.
  const [meterTop, keepMeterTop] = useState<Readonly<{ free: boolean; top: number }> | null>(null);
  // Task 76e (owner answer S1 A): the kept step 2 this page restored (its clarifying questions come back without a call while
  // its line is read); null once another line is read.
  const [restored, setRestored] = useState<V4StartKept | null>(null);
  /**
   * The restored step 2's clarifying questions had not come. JOIN: the server may still have them, or the kept copy may by now, so the page
   * listens and asks no AI; ASK: the person pressed Next, and they are asked for (the server lets it join a call still on its way); null: the
   * page shows none. Stage 1 repairs (Task 4b): opening a kept question never asks an AI.
   */
  const [clarifyGoOn, setClarifyGoOn] = useState<"JOIN" | "ASK" | null>(null);
  // Task 76f (owner answers S1 A, S3 A): the question the account keeps for the step 2 this page holds (its first save's answer,
  // or the one picked up or reopened), as a ref too for the send; the revision it was read at; the check event's language and
  // seats a saved reading carried (a restored reading has neither of its own); a reload on step 2 still reopening from the
  // account; "Not started yet" as last read (null: not read) and its reads; the deletes waiting out their Undo window.
  const [savedId, setSavedIdState] = useState<string | null>(null);
  const savedIdRef = useRef<string | null>(null);
  const [savedRevision, setSavedRevision] = useState<number | null>(null);
  const [savedExtras, setSavedExtras] = useState<Readonly<{ ref: string; language: V4StartReading["language"]; seats: number | null }> | null>(null);
  const [reopening, setReopening] = useState<Readonly<{ id: string; words: string }> | null>(null);
  const [savedList, setSavedList] = useState<readonly SavedQuestionSummary[] | null>(null);
  const [savedListReads, setSavedListReads] = useState(0);
  // Delete and its Undo window are useSavedDeletes's, shared with "My questions" (spec §3.6).
  const { waiting: waitingDeletes, deleteSaved, undoDelete, holdDelete, lineGoing } = useSavedDeletes({
    client: contractClient,
    onGone: (id) => setSavedList((now) => now === null ? now : now.filter((one) => one.id !== id)),
    onBack: (item) => setSavedList((now) => now === null ? now : withQuestionBack(now, item)),
    lines: stepOne,
    // The last kept question went with focus on it: the question box, never step 1 as a whole.
    whenEmpty: () => questionField.current
  });
  /** The page's own half of the kept copy as it was read (null: a copy to be read anew), and how many questions this page has taken up. */
  const [openedPage, setOpenedPage] = useState<string | null | undefined>(undefined);
  const [savedTaken, setSavedTaken] = useState(0);
  const setSavedId = useCallback((id: string | null, revision: number | null = null) => {
    savedIdRef.current = id;
    setSavedIdState(id);
    setSavedRevision(revision);
  }, []);
  /** Another question than the one this page held: a kept one (`copy`), or a new one the account does not keep yet (null). */
  const takeQuestion = useCallback((copy: Readonly<{ id: string; revision: number; page: string | null }> | null): void => {
    setSavedId(copy?.id ?? null, copy?.revision ?? null);
    setOpenedPage(copy === null ? undefined : copy.page);
    setSavedTaken((count) => count + 1);
  }, [setSavedId]);
  // The try of the question step 2 holds (V4StartTry): made at Next, kept with the question, and in this tab's entry until then.
  const [tried, setTriedState] = useState<V4StartTry | null>(null);
  const triedRef = useRef<V4StartTry | null>(null);
  const setTried = useCallback((next: V4StartTry | null): void => {
    triedRef.current = next;
    setTriedState(next);
  }, []);
  /** Words this tab's entry already had a try for (a reload before the account kept the question), or a kept copy about to be read anew. */
  const heldTry = useRef<Readonly<{ words: string; tried: V4StartTry }> | null>(null);
  const copyToReadAnew = useRef<Readonly<{ id: string; revision: number }> | null>(null);
  // Task 70b (read-d2, read-f14): the question is read once, at Next. `readLine` is the line read then (the step-1 words, tidied
  // as R22 sends them); step 2's box starts as it (Task 70c), and nothing typed there is read again. Back keeps both.
  const [readLine, setReadLine] = useState<string | null>(null);
  const [box, setBox] = useState<QuestionBox>(() => boxOf(""));
  const boxWords = boxLine(box);
  const [nextPress, setNextPressState] = useState<NextPress>("IDLE");
  // The press state as a ref too, so a second press in the same moment (before a re-render) sees the first.
  const nextPressRef = useRef<NextPress>("IDLE");
  const setNextPress = useCallback((value: NextPress) => {
    nextPressRef.current = value;
    setNextPressState(value);
  }, []);
  const pressedLine = useRef<string | null>(null);
  // Start and "Just answer it" in flight (a ref for the same reason).
  const startFlight = useRef(false);
  // Answer Q1 / ask-f8: a declined consent keeps the person on step 1, with one line right under Next.
  const [declinedAtNext, setDeclinedAtNext] = useState(false);
  // read-f17: the refusal says one question already waits (shown only while the room notice does not say it).
  const [refusalWaits, setRefusalWaits] = useState(false);
  // Task 75b (ask-d2 A, "Steps aside"): on a phone step 1's Next sits in the bottom bar, which steps aside while the question
  // box has focus, so the keyboard never covers the box. The level block's "What does it change?" opens the honest note.
  const narrow = useNarrow();
  const [boxFocused, setBoxFocused] = useState(false);
  const [levelWhatOpen, setLevelWhatOpen] = useState(false);
  // Task 76 (ask-f13): the rewrite the person accepted in the language pop-up of Next, while it is in force ("Use my words
  // instead" shows under the box); null otherwise.
  const [rewriteLine, setRewriteLine] = useState<string | null>(null);
  // Task 76 (read-d4 A, Task 73's split): the answered questions fold into one line once the person acts on a path.
  const [answersFolded, setAnswersFolded] = useState(false);
  // Task 76: the carry-on box (Task 56), an input or textarea on step 2 having focus (read-f9), and what a refusal at Start
  // was about (the card then says it: one line). Task 76b: a path still being written is the pending note's (choose-f10).
  const [carryOn, setCarryOn] = useState(false);
  const [textFocused, setTextFocused] = useState(false);
  const [refusalStart, setRefusalStart] = useState<"STALE" | "NARROWED" | null>(null);
  // Task 76 (read-d3 B): the box's 1-second highlight, the fly-in's stand-in with less motion.
  const [boxFlash, setBoxFlash] = useState(false);
  const boxFlashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (boxFlashTimer.current !== null) clearTimeout(boxFlashTimer.current);
  }, []);
  const boxField = useRef<HTMLTextAreaElement>(null);
  /**
   * A wording the question check offered instead of a refused question that would be public: on step 2 it replaces the person's own
   * words in the box (the answers' sentences under them stay), on step 1 the question; the cursor goes there. Nothing is sent.
   */
  function putAlternative(text: string): void {
    if (step === "read") {
      setBox((current) => boxOwnWords(current, text));
      focusAfterScreen(boxField);
      return;
    }
    setQuestion(text);
    focusAfterScreen(questionField);
  }
  const stepTwo = useRef<HTMLDivElement>(null);
  // Design Document v2 (16b): the person chose their own words ("Use my words instead") over the sentence that says the question
  // back, until "Show how we read it" or a new reading; and that press puts the cursor in the box once it is drawn.
  const [ownBox, setOwnBox] = useState(false);
  const focusOwnBox = useRef(false);
  // Task 76c (choose-f21, answer Q3): the debate a started question became, when the page opened on its history entry; the
  // logo's own question (read-f2) and the link it holds; a Leave that lets the page go without the browser asking again; and
  // whether the page is still here (a send that ends after the person left touches no other page's entry).
  const [startedRun, setStartedRun] = useState<string | null>(null);
  const [leaveAsking, setLeaveAsking] = useState(false);
  // Task 76f: the logo's question as asked (Task 76c's, or the change not saved yet while the account keeps the question).
  const leaveKey = useRef("v4.ask.leavePaths");
  const brandLink = useRef<HTMLAnchorElement | null>(null);
  const leaving = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  // Task 76c (answer Q3): the page opens on its history entry as it was left. A reload (or a way back) to step 1 or step 2
  // shows step 1 with the entry's words and calls no AI; step 2's entry becomes step 1's, so the address says step 1 again.
  // A started question's entry shows one line with its map, the box empty, and no step 2. Task 76f (owner answer S1 A): step
  // 2's entry naming the question the account keeps reopens step 2 from the account (below), with no AI call.
  // The words come back once the server has said that the person who wrote them is still the one signed in (lib/v4/tabKept.ts).
  const reopenEntry = useRef((): void => undefined);
  // Back from a sign-in that took the tab away (lib/signInTrip.ts): the step as it was is put back from there, newer than what the account keeps.
  const backFromSignIn = useRef(false);
  reopenEntry.current = () => {
    if (backFromSignIn.current) return;
    const held = askHistoryOf(window.history.state);
    if (held === null) {
      // Its words went with a sign-out: the entry is a plain step 1.
      if (namesAskWords(window.history.state)) window.history.replaceState(withoutAskHistory(window.history.state), "", stepOneAddress(window.location.pathname, window.location.search));
      return;
    }
    if (held.step === "started") {
      setStartedRun(held.runId);
      setQuestion("");
      return;
    }
    // What the person wrote while they were on their way stays.
    setQuestion((now) => now.trim().length === 0 || now === initialQuestion ? held.words : now);
    if (held.tried !== undefined) heldTry.current = { words: held.words, tried: held.tried };
    if (held.step === "read" && held.savedId !== undefined) {
      setReopening({ id: held.savedId, words: held.words });
      return;
    }
    if (held.step === "read") {
      window.history.replaceState(withAskHistory(window.history.state, { step: "ask", words: held.words,
        ...(held.tried === undefined ? {} : { tried: held.tried }) }), "",
        stepOneAddress(window.location.pathname, window.location.search));
    }
  };
  useBrowserLayoutEffect(() => {
    openOnAskPlace();
    const wait = namesAskWords(window.history.state) ? tabKeptReady() : null;
    if (wait === null) reopenEntry.current();
    else void wait.then(() => { if (alive.current) reopenEntry.current(); });
  }, []);
  // Someone is signed in: from here on the question they came with is kept as the words they write here are.
  const questionNow = useRef(question);
  questionNow.current = question;
  useEffect(() => {
    if (session === "IN") takeQuestionOffAddress(questionNow.current);
  }, [session]);

  // Intent first (plan 2026-12-21, Task 4; spec §5: "On every plan the person may answer every question shown"): Free's cap of 3
  // choices is gone, so what is sent is the goal itself on every plan (the answers stop at GOAL_ANSWERS_MAX, the wire's room,
  // V4AskQuestions).
  // Task 76 (read-f3): Free-only things read planIsFree, so an unknown plan is never treated as Free.
  const freePlan = ask.planIsFree === true;
  const sentGoal = goal;
  const trimmed = question.trim();
  const longEnough = trimmed.length >= QUESTION_MIN;
  // ASK-3: a crisis message may be very short; it must still reach the crisis help (V3 enables Start for it).
  const crisisText = ask.flagsCrisis(trimmed);
  // Decision 29: the question goes to the small AI only once the person has agreed to the sensitive-data notice, and never in crisis words.
  // Task 70b: step 2 opens only after that yes, and crisis words never reach it; the clarifying call reads the read line, at once.
  const [consented, setConsented] = useState(false);
  // Task 76 (ask-f13): while an accepted rewrite of Next is in force, the clarifying questions are the rewrite's; "Use my
  // words instead" reads the person's own words again (a reply the page already holds comes back with no call).
  const clarifyLine = rewriteLine ?? readLine;
  // Task 76g (read-f1): the questions on screen, and the sentences kept answers hold as they were.
  const [shown, setShown] = useState<ShownQuestions>(NOTHING_SHOWN);
  const [held, setHeld] = useState<ReadonlyMap<string, HeldSentence>>(NO_HELD);
  // Task 50b (owner answer Q4, "Goal in answer"): the words of each "What do you care about most?" a reading brought, so Start marks
  // its answer in the purpose lines (`cares: true`) and the run knows the person stated a goal without reading the words.
  const [caresAsked, setCaresAsked] = useState<readonly string[]>([]);
  // The words of each "What do you want the answer for?" a reading brought: when the AIs choose the paths and the person answered it,
  // Start asks for at least one path that says what the findings mean for that purpose (pathPlanFromMenuForPurpose).
  const [purposeAsked, setPurposeAsked] = useState<readonly string[]>([]);
  // Task 76g: a new line's call is told the earlier wording's questions (the reply's own: the site's country is the page's) and
  // the answers given, within the request's bounds.
  const earlier = useMemo((): AskClarifyEarlier | null => {
    if (shown.line === null || shown.line === clarifyLine || shown.earlier.length === 0) return null;
    // Intent first (Task 4): room for the outcome question and its answer too, the outcome question in the plain question shape.
    const most = WEB_CONTRACT_LIMITS.clarifyAnswersGivenMax;
    const answers = purposeLinesOfGoal({ answers: sentGoal.answers, matters: "" })?.answers ?? [];
    return { questions: shown.earlier.slice(0, most).map(askedAsPlain), answers: answers.slice(0, most) };
  }, [shown, clarifyLine, sentGoal]);
  // Task 76e (read-f23): a restored step 2's questions as shown come back without a call while its line is the one read.
  // None had come when the person left: they are waited for while the server still has them, and otherwise the page shows none.
  const clarifySeed = restored !== null && clarifyLine === restored.readLine ? restored.clarify ?? (clarifyGoOn !== null ? undefined : NO_CLARIFY) : undefined;
  /** Task 4b: the reply the account's copy of this question holds by now, read before an AI is asked for one and before the page says there are none. */
  async function keptClarifyAnswer(): Promise<AskClarifyResponse | null> {
    if (savedIdRef.current === null) return null;
    const { doc } = await contractClient.readSavedQuestion(savedIdRef.current);
    const kept = SavedQuestionDocSchema.safeParse(doc).success ? keptOfSaved(doc as SavedQuestionDoc) : null;
    return kept !== null && kept.readLine === clarifyLine ? kept.clarify : null;
  }
  // Task 4b: what the paths were asked for with, as `start` (below) holds it: Start's lines are worked out before it.
  const [writtenFor, setWrittenFor] = useState<V4StartKept["listsFor"]>(null);
  const clarify = useAskClarify({ active: step === "read" && clarifyLine !== null, question: clarifyLine ?? "", mayCall: consented, earlier,
    joinOnly: clarifyGoOn === "JOIN", beforeStartId: questionIdOf(tried),
    goOnMs: site.latestRoom?.clarify_go_on_ms, keptAnswer: keptClarifyAnswer,
    ...(clarifySeed === undefined ? {} : { seed: clarifySeed }) });
  // Task 76f: the clarifying reply as the account keeps it. Questions that could not be had (nobody asked, or the call failed or was refused)
  // are kept as not come yet: a late reply still goes into the copy, and the person's own Next asks once more. A copy
  // that already says "no questions" goes on saying it.
  const clarifyToKeep = clarify.line === null || clarify.line !== clarifyLine || clarify.waiting ? null
    : clarify.answered ? clarify.reply : clarifySeed === undefined ? null : restored!.clarify;
  // Task 76d (r2-5): the site's country, first among the answers of the question that asks where, never ticked. It is named in the
  // site's language (the page knows no other for the question before its paths come).
  const questionLanguage = catalogLocale(isLocale(locale) ? locale : "en");
  const siteCountry = useMemo(() => siteCountryOf({ locale, countryHint: crisisCountryHint, questionLanguage }),
    [locale, crisisCountryHint, questionLanguage]);
  // Task 76g (read-f1): a reply for the line read now is taken in once, while the page draws (so the questions, the answers and
  // the box change in the same frame as the wait ends). Nothing on screen yet: its questions show. With questions on screen (an
  // earlier wording's, or this one's): a reading that brought nothing back keeps them exactly as they were and says nothing new;
  // one with questions keeps each answer it can (answersAcrossReadings), and sets the others aside.
  const landed = !clarify.waiting && clarify.reply !== null && clarify.line !== null && clarify.line === clarifyLine
    && (shown.seen?.reply !== clarify.reply || shown.seen.line !== clarify.line) ? { reply: clarify.reply, line: clarify.line } : null;
  if (landed !== null) {
    // Task 76d (answer Q4): version 2's "What do you care about most?" comes last (clarifyingQuestions), answered like any other.
    const fresh = clarifyingQuestions(landed.reply);
    const caresText = landed.reply.source === "AI" ? landed.reply.cares?.text : undefined;
    if (caresText !== undefined && !caresAsked.includes(caresText)) setCaresAsked([...caresAsked, caresText]);
    const purposeText = landed.reply.source === "AI" ? landed.reply.purpose?.text : undefined;
    if (purposeText !== undefined && !purposeAsked.includes(purposeText)) setPurposeAsked([...purposeAsked, purposeText]);
    const after = fresh.map((one) => withSiteCountryFirst(one, siteCountry));
    const onScreen = [...shown.questions, ...shown.kept];
    if (onScreen.length === 0) {
      setShown({ ...NOTHING_SHOWN, line: landed.line, earlier: fresh, questions: after, seen: landed });
    } else if (after.length === 0) {
      setShown({ ...shown, quiet: true, seen: landed });
    } else {
      const before = sentGoal.answers.filter(answerCounts).map((given) => ({
        given, question: onScreen.find((one) => one.text === given.question) ?? { text: given.question, answers: [given.answer] }
      }));
      const across = answersAcrossReadings(before, after, questionLanguage);
      const asked = new Set(after.map((one) => one.text));
      const kept: ClarifyQuestion[] = [];
      const answers: V4GoalAnswer[] = [];
      const moves: Array<Readonly<{ from: string; to: string }>> = [];
      const nextHeld = new Map<string, HeldSentence>();
      for (const { given, to } of across.kept) {
        const was = before.find((one) => one.given === given)?.question;
        const sentence = sentenceIn(given, onScreen, held);
        // A typed answer stays under its own question's words: that question's block, or one of its own after the new ones.
        // Intent first (Task 4): an offered answer takes the marks of the question it now sits under (withOutcomeMarks).
        const under = after.find((one) => one.text === to);
        const now: V4GoalAnswer = given.other ? given : withOutcomeMarks(under ?? { text: to, answers: [given.answer] }, {
          question: to, other: false,
          answer: under?.answers.find((offered) => sameAnswerWords(offered, given.answer, questionLanguage)) ?? given.answer
        });
        if (given.other && !asked.has(to) && was !== undefined) kept.push(was);
        if (given.question !== to) moves.push({ from: given.question, to });
        if (sentence !== null) nextHeld.set(to, { answer: now.answer, other: now.other, text: sentence });
        answers.push(now);
      }
      // A line set aside before stays until put back, at the end; each new one where its question was in the earlier list.
      const setAside: SetAsideAnswer[] = [
        ...shown.setAside.map((aside) => ({ ...aside, at: Number.MAX_SAFE_INTEGER })),
        ...across.setAside.map((aside) => {
          const place = onScreen.findIndex((one) => one.text === aside.question.text);
          return { ...aside, at: place === -1 ? aside.at : place };
        })
      ];
      const order = [...after, ...kept].map((one) => one.text);
      setGoal({ ...goal, answers: [...answers].sort((first, second) => order.indexOf(first.question) - order.indexOf(second.question)) });
      setBox(boxRekeyAll(across.setAside.reduce((emptied, aside) => boxRemove(emptied, aside.given.question), box), moves));
      setHeld(nextHeld);
      setShown({ line: landed.line, earlier: fresh, questions: after, kept, setAside, quiet: false, seen: landed });
    }
  }
  const questions = useMemo(() => [...shown.questions, ...shown.kept], [shown]);
  // Task 76 (read-d3): the box holds exactly the answers sent, one sentence each, in the questions' order (an answer kept by
  // a new reading keeps its sentence too). Laid out before the browser paints, so a tap never shows a box without its sentence.
  useBrowserLayoutEffect(() => {
    setBox((current) => boxWithAnswers(current, sentGoal, questions, held));
  }, [sentGoal, questions, readLine, held]);
  // Intent first (plan 2026-12-21, Task 7): what the box says and how step 2 reads it are worked out before the start step's hook,
  // which takes the box material ("Show me the paths" posts it with the lists).
  const clarifyReplyShown = clarify.line !== null && clarify.line === clarifyLine && !clarify.waiting ? clarify.reply : null;
  // "Just answer it" sends the question alone, tidied the same way (so its title is the person's whole words); Next reads this line.
  const plain = useMemo(() => composeQuestion(trimmed, EMPTY_GOAL, newDebateCatalog), [trimmed, newDebateCatalog]);
  const boxLongEnough = boxWords.length >= QUESTION_MIN;
  const boxCrisis = ask.flagsCrisis(boxWords);
  // Task 76 (read-d3): Start sends what the box says (ASK-5: or the rewrite accepted at a Start of exactly this line).
  const sentLine = accepted !== null && accepted.basis === boxWords ? accepted.text : boxWords;
  const quickLine = accepted !== null && accepted.basis === plain ? accepted.text : plain;
  const tooLong = byteLength(sentLine) > askQuestionMaxBytes();
  // Design Document v2 (16b), "How we read your question": when the reply on screen says the question back in one sentence
  // (`restatement`), step 2 shows the person's question as its heading and that sentence in the card, where the box was; the
  // stretches that stand for an answer lead to their questions, whose assumed answers are drawn as assumptions. Start sends the
  // box and the person's answers exactly as before and, with them, each assumption still showing, marked as assumed (pressStart).
  // The box takes the sentence's place by "Use my words instead",
  // and by itself whenever it has something to say that the sentence does not: words too short or too long to send, crisis
  // words, a rewrite in force (whose own "Use my words instead" sits under the box), or anything in it the page did not put
  // there (words typed in it, a card's question made the person's). The box's 1-second highlight needs no rule here: it is
  // only ever put on a box that is on screen (answerQuestion). With no such reply, step 2 is as it was.
  const readReply = clarifyReplyShown !== null && clarifyReplyShown.source === "AI" && clarifyReplyShown.restatement !== undefined
    && shown.seen?.reply === clarifyReplyShown ? clarifyReplyShown : null;
  const restated = readReply !== null;
  // The box without the answers' sentences: the person's words, and anything they typed under them.
  const bareBox = useMemo(() => box.placed.reduce((emptied, placed) => boxRemove(emptied, placed.key), box), [box]);
  const boxAsRead = clarifyLine !== null && boxLine(bareBox) === boxLine(boxOwnWords(boxOf(""), clarifyLine));
  const boxSays = !boxLongEnough || tooLong || boxCrisis || rewriteLine !== null || !boxAsRead;
  const boxStands = !restated || ownBox || boxSays;
  const readSentence = useMemo(() => (readReply === null ? [] : readParts(readReply, goal)), [readReply, goal]);
  // Task 70b: the check is read once, for the read line (the hook asks nothing again for the same line and starts over
  // for a new one); intent first (Task 7): the lists wait for "Show me the paths". Task 76: what they hold shows on step 2's
  // card. `active` stays tied to the step (Task 71's note: a later flip of the crisis patterns or of the length must never
  // start read-f1's re-read of a stale card without Back and Next; step 2 opens only for words that passed both).
  // Task 76e: the start step of the latest room read (a failed read of the update check keeps the one before; useSiteVersion).
  const startRoom = site.latestRoom?.start_step ?? null;
  // The end game, stage 1: the shares are said from a read of the lines Start would send now, never from one of other lines (that one
  // would promise too little, or too much), and never from a room that is only kept because a read failed (it may be another depth's).
  // Until theirs answers, or after it failed: the one this page already has for them, else none.
  const sharesRoom = ask.roomForLines === false || ask.room === null ? depthRooms[mode] : site.latestRoom;
  const sharesStep = sharesRoom?.start_step ?? null;
  const start = useStartPaths({
    active: step === "read" && readLine !== null && consented,
    questionLine: readLine ?? "",
    siteLanguage: catalogLocale(isLocale(locale) ? locale : "en"),
    readingLevel: level,
    // Intent first (Task 7): the box as it stands and the answers Start would send with it (the ticked ones, the assumed outcome
    // answer, the sentence's assumptions; never `harm`, which the lists and the merge have no place for), read at the press.
    box: { line: boxWords, answers: startPurposeLines()?.answers ?? NO_ANSWERS },
    room: startRoom,
    noStartStep: ask.room !== null && startRoom === null,
    shareRoom: sharesStep,
    freePlan,
    // Intent first (Task 8): while a Start is pressed (its plan's read, its Undo window, its send), a list written again waits, so the
    // debate starts with the list the person saw.
    holdMenu: pending !== null || checkingPlan !== null,
    // Task 8 review, round 2: signed in again, a write-again's signed-out line goes.
    signedIn: session === "IN",
    // Task 76e: a restored step 2 opens as kept, and nothing is posted for it.
    ...(restored === null ? {} : { kept: restored }), beforeStartId: questionIdOf(tried)
  });
  if (writtenFor !== start.listsFor) setWrittenFor(start.listsFor);
  const plan = start.plan;
  // The path being linked, for the list and for the bar under it, while the list shows; and the joined words Start found empty.
  const [linkingPath, setLinkingPath] = useState<string | null>(null);
  const [emptyJoined, setEmptyJoined] = useState<ReturnType<typeof pathPlanEmptyJoined>>(null);
  const listShown = plan !== null && (start.phase === "READY" || start.phase === "STALE") && step === "read";
  useEffect(() => {
    if (listShown) return;
    setLinkingPath(null);
    setEmptyJoined(null);
  }, [listShown]);
  // The list was written again: the new one may name another path by the same key, so a linking begun on the old one ends.
  useBrowserLayoutEffect(() => { setLinkingPath(null); }, [start.listsFor]);
  const linking = listShown ? linkingPath : null;
  /** Nothing is ticked: there is nothing to start, and no share of the quota to say. */
  const noneTicked = listShown && plan.paths.length === 0;
  // The one-company notice holds the exact ask the server held: any change of what that ask was made of (the question in either step's
  // box, the step, the answers and what the answer is for, the depth, the level, the paths and how wide, the carry-on box) drops it, the
  // notice with it, so its "Start with one company" only ever sends what is on screen.
  useEffect(() => {
    setOneCompany(null);
  }, [step, question, boxWords, goal, mode, level, plan, start.width, carryOn]);
  // Finding 22 (design C): the paths Start would send, and their typical line from the read of the depth pressed (kept per query, so a
  // press of Quick look / Thorough changes the line and the one meter at once); the latest read until that depth was read.
  const stepTwoPaths = plan?.paths.length ?? start.width;
  const stepTwoTypical = startRoom === null ? null
    : typicalShareLine(startTypicalShare(depthRooms[mode] ?? sharesRoom, stepTwoPaths), "debate", locale);
  // 25-gates.js QuestionLanguage: the language pop-up stands over step 1, where the question was typed. The offer comes from
  // step 2's reading stream (Task 76, ask-f7), so while it waits for an answer the page behind it draws step 1 (the words as
  // typed, Next) in step 2's place; step 2 keeps its state and comes back with Use or Keep, and "Edit my question" stays on step 1.
  const languageOver = step === "read" && start.languageOffer !== null;
  const stepOneShown = step === "ask" || languageOver;

  // Task 76f (saved-questions spec §3.3; owner card "When saved"): the account keeps step 2 once its check passed: signed in, the
  // start step on the site, the consent given, step 2 shown (not during Start's Undo window, nor after its send), no language offer
  // waiting, no refusal, and a reading that was checked. So nothing is saved before Next, after a declined consent or crisis help.
  const reading = start.reading;
  const savingOn = session === "IN" && startRoom !== null && consented && step === "read" && pending === null && reading !== null
    && start.languageOffer === null && start.phase !== "REFUSED" && !(reading.end === "NONE" && UNCHECKED_REASONS.has(reading.noneReason ?? ""));
  // The document: the reading the server signed (with the language and seats a saved reading carried, which a restored one has
  // not), and the page's own state: the box, the answers, the clarifying questions as shown, the plan, How wide, the mode and
  // the carry-on tick. A reading with no list keeps an empty plan.
  const savedDoc = useMemo(() => {
    if (reading === null) return null;
    const extras = savedExtras !== null && savedExtras.ref === reading.check.ref ? savedExtras : null;
    const signed: V4StartReading = { ...reading, language: reading.language ?? extras?.language ?? null, seats: reading.seats ?? extras?.seats ?? null };
    const kept: V4StartKept = {
      v: 1, readLine: reading.checkedLine, box, sentGoal, clarify: clarifyToKeep, check: reading.check, menu: reading.menu, lists: [],
      lateLists: reading.lateLists, end: reading.end, ...(reading.noneReason === undefined ? {} : { noneReason: reading.noneReason }),
      plan: plan ?? { ...pathPlanFromPicks([], freePlan), width: start.width }, width: start.width, mode, carryOn,
      // Task 76m (spec §3.2): the AI's combined words of the reading, also a combine undone before this save.
      written: start.written,
      // Intent first (Task 7): whether "Show me the paths" was pressed, and the material the lists were asked for.
      listsAsked: reading.listsAsked, listsFor: reading.listsFor,
      ...(tried === null ? {} : { tried })
    };
    return savedDocOf({ kept, reading: signed });
  }, [reading, tried, savedExtras, box, sentGoal, clarifyToKeep, plan, freePlan, start.width, mode, carryOn, start.written]);
  // What goes at once (spec §3.3): each part an AI has written as it lands (a list, the clarifying questions, the lists put together, a
  // late merge), the reading's end, a press for the paths (that they were asked for, and when), and a path's AI words written or given up
  // (COMBINE_WRITTEN, COMBINE_FAILED), so a reload in the next moment loses none of them. Every other change waits SAVE_PAUSE_MS.
  const savedMoment = `${reading?.end ?? ""} ${reading?.menu?.ref ?? ""} ${reading?.lateLists.length ?? 0} ${clarifyToKeep?.source ?? ""} `
    + `${String(reading?.listsAsked ?? false)} ${String(tried?.at ?? 0)}`;
  const writingKeys = useMemo(() => plan === null ? [] : [...plan.paths, ...plan.more].filter((path) => path.wording === "WRITING").map((path) => path.key),
    [plan]);
  const [saveAtOnce, setSaveAtOnce] = useState(0);
  const lastSavedMoment = useRef<Readonly<{ moment: string; writing: readonly string[] }>>({ moment: savedMoment, writing: writingKeys });
  useEffect(() => {
    const before = lastSavedMoment.current;
    lastSavedMoment.current = { moment: savedMoment, writing: writingKeys };
    const settled = before.writing.some((key) => !writingKeys.includes(key) && [...(plan?.paths ?? []), ...(plan?.more ?? [])]
      .some((path) => path.key === key));
    if (before.moment !== savedMoment || settled) setSaveAtOnce((count) => count + 1);
  }, [savedMoment, writingKeys, plan]);
  /** Task 76f: the first save's id, in memory and in step 2's history entry beside the words (never in the address). */
  const keepSavedId = useCallback((id: string): void => {
    setSavedId(id);
    if (!alive.current) return;
    const entry = askHistoryOf(window.history.state);
    if (entry?.step === "read") window.history.replaceState(withAskHistory(window.history.state, { step: "read", words: entry.words, savedId: id,
      ...(entry.tried === undefined ? {} : { tried: entry.tried }) }), "");
  }, [setSavedId]);
  const save = useSavedQuestion({ enabled: savingOn, savedId, revision: savedRevision, ...(openedPage === undefined ? {} : { openedPage }),
    taken: savedTaken, doc: savedDoc, immediate: saveAtOnce, client: contractClient,
    onSavedId: keepSavedId });
  // Owner answers S1 A and S2 A: the account keeps this question (its first save landed and saving has not stopped); then only a
  // change not saved yet is at risk when leaving (a reload reopens step 2 from the account).
  const accountKeeps = savedId !== null && save.state !== "OFF" && save.state !== "STOPPED";
  const changeUnsaved = accountKeeps && (save.state === "PENDING" || save.state === "SAVING" || save.state === "FAILED");
  // Spec §3.10: a picked-up reading that no longer verifies (a plan change, a new signing key) opens as left, to be read again.
  const staleOnOpen = useRef<string | null>(null);
  const markStale = start.markStale;
  useEffect(() => {
    const ref = staleOnOpen.current;
    if (ref === null || reading?.check.ref !== ref) return;
    staleOnOpen.current = null;
    markStale();
  }, [reading, markStale]);

  // Task 76f (spec §3.4; owner card "Where shown"): "Not started yet" is read on step 1 when signed in on a site with the start
  // step: as the page opens, after each Back to step 1, and after a Pick up found its question gone. The question whose step 2
  // this page holds is not listed, nor one waiting out its Delete.
  const putAway = usePutAway().away;
  // Put away by the browser, or not known whose session it is: none of the list is on the page.
  const away = useSessionDoubt() || putAway;
  const listOffered = session === "IN" && startRoom !== null && reopening === null && !away;
  const onStepOne = step === "ask";
  // One kept, started or deleted elsewhere joins or leaves the list by itself; only the list is drawn again, never the question box.
  const { sent: savedReadSent, stands: savedReadStands } = useOwnListNews({ on: onStepOne && listOffered, read: () => contractClient.listSavedQuestions(),
    same: (read) => same(read.questions, savedList), draw: (read) => setSavedList(read.questions) });
  useEffect(() => {
    if (away) setSavedList(null);
    if (!onStepOne || !listOffered) return undefined;
    let live = true;
    void (async () => {
      const mine = savedReadSent();
      try {
        const read = await contractClient.listSavedQuestions();
        if (live && savedReadStands(mine)) setSavedList(read.questions);
      } catch {
        // Nothing to show: the list stays as it was.
      }
    })();
    return () => { live = false; };
  }, [away, onStepOne, listOffered, savedListReads, savedReadSent, savedReadStands]);
  const heldSavedId = readLine === null ? null : savedId;
  const notStartedItems = useMemo(() => (savedList ?? [])
    .filter((one) => one.id !== heldSavedId && !waitingDeletes.some((waiting) => waiting.item.id === one.id)), [savedList, heldSavedId, waitingDeletes]);
  const readGroupId = (about: ReadAbout): string => `${ids}-about-${about}`;
  // The questions draw the assumptions only while the sentence that explains them shows.
  const readAssumptions = boxStands ? undefined : new Map(readSentence.flatMap((part) => (part.kind === "ANSWER"
    ? [[part.question, { groupId: readGroupId(part.about), answer: part.assumedAnswer }] as const] : [])));
  // The heading above the card: the person's words as the box has them now (the line read at Next until they change them).
  const askedWords = ownWords(boxLine(bareBox)) || (readLine ?? "");
  // The redesign (10-ask.js, AskPathsWaiting): while the AIs read the question and nothing in the box asks to be seen, the
  // reading's place is held (the sentence's grey lines) and the head's state line says the AIs are at it. A box that holds
  // more than the question (answers kept from an earlier reading, read-f1) shows at once instead.
  const readWaits = clarify.waiting && clarifySeed === undefined && readReply === null && !ownBox && !boxSays && box.placed.length === 0;
  // The step's heading is the card's title or, with a sentence, the person's question above the card. When one takes the
  // other's place while it holds the focus (the reading lands after the step opened), the focus goes to the new one.
  const [headingRestated, setHeadingRestated] = useState(restated);
  const headingHeldFocus = useRef(false);
  if (headingRestated !== restated) {
    setHeadingRestated(restated);
    headingHeldFocus.current = typeof document !== "undefined" && readHeading.current !== null && document.activeElement === readHeading.current;
  }
  useBrowserLayoutEffect(() => {
    if (!headingHeldFocus.current) return;
    headingHeldFocus.current = false;
    readHeading.current?.focus();
  }, [restated]);
  // "Use my words instead": the cursor goes into the box as soon as it is drawn.
  useBrowserLayoutEffect(() => {
    if (!focusOwnBox.current) return;
    focusOwnBox.current = false;
    boxField.current?.focus();
  }, [ownBox]);
  // A press is busy from its consent until it is sent or comes back (its plan read, its Undo window, its send).
  const busy = ask.submitting || pending !== null || checkingPlan !== null;
  // W3-4 (the money rule, owner 31 Oct): before a new question, its share of today; when new starts wait for the day,
  // week or month reset, that line with the time takes the place of today's room notice. Shares only, never a price.
  // public-f24 (owner's screen review, 3 Nov): step 1's one V4 line whichever server switch is in force, never the older
  // "will start by itself … Or upgrade" sentences; read-f19 / public-f14: the share names its own window (lib/v4/money.ts).
  const startsWait = limitLine(ask.room, locale);
  // Step 2 (above the bar) belongs to the start-step session (everything from the Next press onward). Task 76 (choose-f14):
  // the bar's own share is step 2's one share line; above it only the reset line or the room notice.
  const stepTwoWait = startsWaitLine(ask.room, locale);
  const shortHint = trimmed.length > 0 && !longEnough && !crisisText;
  // Decision 13: before every Start press of a Free person, in their language (the sentence is in all 35 catalogues). The ask then says it was shown.
  const publicNotice = ask.freePublicNotice === true
    ? <FreeNotice words={t(newDebateCatalog, "newDebate.freePublicNotice")} />
    : null;
  // What the first paint may take from the server's word about the session, until the page's own read answers.
  const expects = session === "CHECKING" ? hint : null;
  // A visitor the server saw with no session is a stranger, whose step 1 shows the notice once their plan could not be read: it
  // stands there from the first paint, so nothing under the box is pushed down when that read ends.
  const stepOneNotice = publicNotice ?? (hint === "OUT" && session !== "IN" && ask.planState === "LOADING"
    ? <FreeNotice words={t(newDebateCatalog, "newDebate.freePublicNotice")} />
    : null);

  // Step 1's own lines. ask-f14 / read-f18: the one reason line under the box says why a step-1 button cannot be pressed
  // yet (an empty box, a few letters, a question too long to send), and both buttons are described by it, so screen
  // readers hear it too. ask-f18 / ask-d4 C: when new questions wait for a reset, one line above the box names the
  // window and the time; the box keeps the words. Below the buttons stay the share and the room notice (late parts,
  // ask-f16), the reset line no longer among them.
  const quickTooLong = byteLength(quickLine) > askQuestionMaxBytes();
  const reasonKey = trimmed.length === 0 ? "v4.ask.typeFirst" : shortHint ? "v4.ask.tooShort" : quickTooLong ? "v4.ask.tooLong" : null;
  const usedUp = usedUpLine(ask.room, locale);
  // Task 70b (read-f17): while the room notice says one question already waits (sentence D), both buttons wait, described by it.
  const waitingShown = alreadyWaitingShown(ask.room);
  const stepOneWhy = [usedUp === null ? null : `${ids}-usedup`, waitingShown ? `${ids}-room` : null, reasonKey === null ? null : `${ids}-why`]
    .filter((id): id is string => id !== null).join(" ") || undefined;
  // Task 76 (choose-f14): step 1's share is the share of the room's default width (Free: at most 3 paths), in the same unit
  // as step 2's (planIsFree); a room with no start step keeps the room read's own share. Task 76b: the same share in the note.
  const stepOnePercent = stepOnePercentOf(ask.room, freePlan);
  // The typical line, when the server sent it (what similar finished runs usually take); else today's line, unchanged.
  const startShare = typicalShareLine(stepOneTypicalOf(ask.room, freePlan), "debate", locale)
    ?? startShareLine(stepOnePercent === null || ask.room === null ? ask.room : { ...ask.room, start_share_percent: stepOnePercent }, freePlan);
  // UX review finding 22, design C (owner, 14 Dec 2026): under the level choice, what the pressed level will do at the default width
  // and a quick look: its share, how long it usually takes, and the one meter (the same as the start bar's), which moves at each
  // press of a level. Where no share can be said once the room answered: say so, with the quota now.
  const stepOneStep = depthRooms.quick?.start_step ?? null;
  const stepOneWidth = stepOneStep === null ? null
    : freePlan ? Math.min(stepOneStep.widths.default, PATH_PLAN_LIMITS.freePathsMax) : stepOneStep.widths.default;
  const keptTop = meterTop !== null && meterTop.free === freePlan ? meterTop.top : null;
  const stepOneMeter = stepOneWidth === null ? null : shareMeterOf({ room: depthRooms.quick, otherRoom: depthRooms.thorough,
    otherMode: freePlan ? null : "thorough", widths: freePlan ? [] : stepOneStep!.widths.options, width: stepOneWidth, keepTop: keptTop });
  const stepTwoMeter = startRoom === null ? null : shareMeterOf({ room: depthRooms[mode],
    otherRoom: freePlan ? null : depthRooms[mode === "quick" ? "thorough" : "quick"], otherMode: freePlan ? null : mode === "quick" ? "thorough" : "quick",
    widths: freePlan ? [] : startRoom.widths.options, width: stepTwoPaths, keepTop: keptTop });
  const wantedTop = Math.max(stepOneMeter?.top ?? 0, stepTwoMeter?.top ?? 0);
  useEffect(() => {
    if (wantedTop > 0 && (meterTop === null || meterTop.free !== freePlan || meterTop.top !== wantedTop)) keepMeterTop({ free: freePlan, top: wantedTop });
  }, [wantedTop, freePlan, meterTop]);
  // The share, the time line and the meter come from reads that answer one after the other (the plan; this choice under the plan's
  // own settings; the other depth), and each one landing used to push what stands under it further down. Their room is kept for
  // as long as the reads may still bring them (V4StartImpact's `hold`): for a signed-in person, and before the page's own session
  // read answers for one the server saw signed in. Until the plan is known it is taken for one with How wide and both depths (the
  // fuller meter), so a paying person's page stands still; a team grant's page has no meter to wait for. Nothing is kept once a
  // read failed (the plan's, twice; or a later one, which leaves no room): the page then shows no share, and says none is coming.
  const readsComing = session !== "IN" ? expects === "IN"
    : ask.planState === "LOADING" || (ask.planState === "KNOWN" && ask.room !== null && !("funding" in ask.room));
  // A read of the choice on screen that answered with no meter (a server that sends no usual share): no room is kept for one after it.
  const shownRoomRead = (step === "ask" ? depthRooms.quick : depthRooms[mode]) !== null;
  const shownMeterNone = (step === "ask" ? stepOneMeter : stepTwoMeter) === null;
  const [bareRead, setBareRead] = useState(false);
  useEffect(() => {
    if (shownRoomRead) setBareRead(shownMeterNone);
  }, [shownRoomRead, shownMeterNone]);
  const impactHoldOf = (room: AskRoom | null, widths: readonly number[] | undefined, other: DigMode): ImpactHold | null => !readsComing ? null : {
    lines: room === null && !bareRead,
    marks: freePlan ? null : widths ?? HELD_WIDTHS,
    ring: !freePlan && depthRooms[other] === null ? other : null
  };
  const heldShare = sharePermilleText(HELD_SHARE_PERMILLE, locale);
  const stepOneImpact = (
    <div className="stack g8 a4AskImpact">
      {/* keyed on what it says, so a new share fades in instead of being swapped */}
      {startShare !== null ? (
        <div key={JSON.stringify(startShare)} className="ap-reveal"><V4MoneyLines lines={[startShare]} catalog={catalog} /></div>
      ) : readsComing && ask.room === null && ask.planState === "LOADING" ? (
        // The share line's room before the first read: its own sentence with stand-in figures, unseen, so it wraps as the real one will.
        <p className="sm t2 m4PanelHint m4MoneyLine a4ImpactHeld" aria-hidden="true"
          data-text={t(catalog, "v4.share.typical.day", { month: heldShare, day: heldShare, high: heldShare })} />
      ) : null}
      <V4StartImpact
        catalog={catalog}
        quotaCatalog={billingCatalog}
        locale={locale}
        tone="page"
        meter={stepOneMeter}
        ready={stepOneWidth === null ? null : readyLineOf(stepOneStep, stepOneWidth)}
        noEstimate={ask.room !== null && startShare === null && stepOnePercent === null}
        hold={impactHoldOf(depthRooms.quick, stepOneStep?.widths.options, "thorough")}
      />
    </div>
  );
  const stepOneRoomLines = (
    <>
      {startsWait === null ? (
        <div id={`${ids}-room`}>
          <RoomNotice room={ask.room} catalog={{ ...newDebateCatalog, ...billingCatalog }} locale={locale} />
        </div>
      ) : null}
    </>
  );
  // ask-d1 D: the seed of the map, for a first visit only (signed out, or an account with no debate yet).
  const firstVisit = session === "OUT" || (session === "IN" && shelf.load.status === "READ" && !shelf.load.read.anyRows);
  // A visitor the server saw with no session is on a first visit: its seed and its promise line stand from the first paint.
  const firstVisitShown = firstVisit || expects === "OUT";
  // ask-d1 A (in D): the promise line too is for first visits only; returning people never see it. Until the account
  // says which (ask-f16), its place is held, then closed at once for a returning person. A person the server saw signed in
  // is most often a returning one, whose page has the Beta note there instead: that note's place is the one held for them
  // (`betaHeld`), so the level choice under it does not jump when "My questions" is read.
  const visitUnknown = session === "CHECKING" || (session === "IN" && shelf.load.status === "LOADING");
  const betaHeld = visitUnknown && !firstVisitShown && hint === "IN";
  const promise: "SHOW" | "HOLD" | "NONE" = firstVisitShown ? "SHOW" : visitUnknown && !betaHeld ? "HOLD" : "NONE";
  // ask-d1: sign-in sends the person back to this page, its address as it is (the one rule of lib/signInWayBack.ts, which
  // keeps only an allowed way back). No level rides it; the level choice starts on Plain words again on the way back, as on every
  // visit. Read from the address each time it is drawn (who is signed in is known only in the browser, never on the server): once
  // somebody was signed in, their question has left the address, and a link kept from before would hand it to whoever signs in next.
  const signInHref = session === "OUT" ? signInHrefFor(currentReturnPath()) : "/login";
  // ask-d1 A: the sign-in panel at Next is the start-step session's. Until it lands, a signed-out visitor's Next and "Just
  // answer it" go to sign in (with the way back), and a grey line under Next says so; nothing reaches the consent screen or
  // step 2 without a session. While the session is unknown both wait.
  const signedOut = session === "OUT";
  const sessionUnknown = session === "CHECKING";
  // V, 2026-09-30 (ask-f3: "even signed out"): words of a person in crisis get the help numbers before any sign-in step.
  // The page stays and nothing is sent: useV4Ask's own first check opens the help screen and stops there.
  const helpBeforeSignIn = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (trimmed.length === 0) return;
    const crisis = ask.readsAsCrisisNow(trimmed);
    if (crisis === false) return;
    event.preventDefault();
    if (crisis === true) {
      void ask.submit(trimmed, "quick", "ask");
      return;
    }
    // The check's script has not arrived yet (lib/crisisCheck.ts): the link waits for the check's answer, then goes where it
    // was going. Words of a person in crisis open the help screen instead; a check that cannot be made stays on the page.
    const href = event.currentTarget.href;
    void Promise.resolve(ask.offerCrisisHelp([trimmed])).then((stopped) => {
      if (!stopped) window.location.assign(href);
    });
  };
  // ask-d1: the signed-out Next, which Enter presses too (ask-f17).
  const signInNext = useRef<HTMLAnchorElement>(null);

  // Task 70b (choose-f3, ask-f2, read-f17): what keeps Next and "Just answer it" waiting besides the words and the session:
  // the plan still being read ("Getting ready…"), new questions waiting for a reset, one question already waiting. Their press
  // then reads nothing and counts nothing. ask-f3 (4 Nov night): crisis words keep both pressable, with their usual words,
  // for the help screen alone, whatever else greys them.
  const planLoading = ask.planState === "LOADING";
  const stepOneHeld = planLoading || stepTwoWait !== null || waitingShown;
  const helpFirst = crisisText;
  const nextGreyed = nextPress !== "IDLE" || (!helpFirst && (!longEnough || busy || sessionUnknown || stepOneHeld));
  const justGreyed = nextPress !== "IDLE" || (!helpFirst && (!longEnough || busy || quickTooLong || sessionUnknown || stepOneHeld));
  // "Getting ready…" is for a plan read that takes long enough for the words to be read. Before that both buttons keep their
  // own words, greyed, so an ordinary load does not swap the words on them a moment after they were drawn.
  const [planSlow, setPlanSlow] = useState(false);
  useEffect(() => {
    if (!planLoading) {
      setPlanSlow(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setPlanSlow(true), GETTING_READY_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [planLoading]);
  const gettingReady = planLoading && planSlow && !helpFirst;

  /** ask-f3: crisis words get the help screen first, whatever their length; nothing else happens (no consent, no AI, no step). */
  // Its answer comes within the press when the check's script is here, and as a promise when it is still on its way.
  function helpFirstAt(words: string): boolean | Promise<boolean> {
    return words.length > 0 && ask.offerCrisisHelp([words]);
  }

  // ask-f17: Enter presses Next on a computer; a phone (a coarse pointer, read once mounted) keeps its new line.
  const coarsePointer = useRef(false);
  useEffect(() => {
    coarsePointer.current = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  }, []);

  // Changing step moves focus to the new step's heading or the question, and back to the top.
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    window.scrollTo({ top: 0 });
    if (step === "read") readHeading.current?.focus();
    else questionField.current?.focus();
  }, [step]);

  // ask-f19: the step-1 box follows the words' height (and the width the page now has); Task 76b: also once it is back.
  const pendingShown = pending !== null;
  useBrowserLayoutEffect(() => {
    if (!stepOneShown || pendingShown) return;
    growToWords(questionField.current);
  }, [question, stepOneShown, pendingShown]);
  useEffect(() => {
    if (!stepOneShown) return;
    const regrow = () => growToWords(questionField.current);
    window.addEventListener("resize", regrow);
    return () => window.removeEventListener("resize", regrow);
  }, [stepOneShown]);
  // QuestionLanguage: Use or Keep brings step 2 back in step 1's place, with nothing holding focus (what held it went with
  // step 2); focus goes to step 2's heading, as when step 2 first opened. "Edit my question" is step 1's own move (above).
  const languageWasOver = useRef(false);
  useEffect(() => {
    if (languageOver) {
      languageWasOver.current = true;
      return;
    }
    if (!languageWasOver.current) return;
    languageWasOver.current = false;
    if (step === "read" && focusIsLost()) readHeading.current?.focus();
  }, [languageOver, step]);

  /** A press was stopped for the notice that the debate is public, and the keyboard has not gone to the notice yet. */
  const [noticeHeld, setNoticeHeld] = useState(false);
  /** Task 76b: a new press clears what the last one said (its refusal, its declined consent, its plan line, "Cancelled."). */
  function clearPressLines(): void {
    setRefusal(null);
    setOneCompany(null);
    setRefusalWaits(false);
    setPlanUnknown(false);
    setChangedAtCheck(null);
    setDeclinedAtStart(null);
    setUndone(false);
    setNoticeHeld(false);
  }

  // What a press is made of, as it was at the press and as it is now (planAtPress).
  const madeOf = [step, question, boxWords, goal, mode, carryOn, ownBox] as const;
  // What the site itself may bring meanwhile (the questions' reply, another list of paths): a press dropped then is not the person's change.
  const brought = [clarify.reply, start.menu?.menu.menu_id] as const;
  const madeOfNow = useRef<Readonly<{ parts: readonly unknown[]; plan: PathPlan | null; brought: readonly unknown[] }>>({ parts: madeOf, plan, brought });
  madeOfNow.current = { parts: madeOf, plan, brought };
  useEffect(() => {
    // The keyboard goes to the line, never out of a text box the person is typing in (the line is announced there).
    if (changedAtCheck !== null && !textFocused && !boxFocused) changedLine.current?.focus();
  }, [changedAtCheck]);
  // A press stopped for the notice that the debate is public: the keyboard goes to the notice, once it is drawn and the button is back
  // (never out of a text box, as above).
  useEffect(() => {
    if (!noticeHeld || !ask.freePublicNotice || pendingShown || checkingPlan !== null) return;
    setNoticeHeld(false);
    if (textFocused || boxFocused) return;
    (step === "ask" ? stepOne : stepTwo).current?.querySelector<HTMLElement>(".a4AskPublicNotice")?.focus();
  }, [noticeHeld, ask.freePublicNotice, pendingShown, checkingPlan]);
  /**
   * Task 76b, rule 2b (read-f3, 4 Nov night): while the plan is unknown (FAILED, or not read yet on a page loaded on step 2),
   * a press first reads the room once more, with "Checking your plan…" on what was pressed and nothing waiting. A read that
   * answers names the plan the press goes on with; one that fails says "We couldn't check your plan. Try again." and nothing is
   * sent (the coordinator's ruling: a wrong shape cannot be undone after the send), so null. The next press tries again. Null too,
   * with nothing sent: the person changed what the press was made of, or went back, while it read; or the read names Free and the
   * notice that the debate will be public was not on the page at the press (it stands above Start then, and the next press carries it).
   * `noticeStood`: whether it was; for a press that waited for the lists, at that press, not when the lists came.
   */
  async function planAtPress(press: StartPress, noticeStood: boolean): Promise<Readonly<{ free: boolean; room: AskRoom | null; readNow: boolean }> | null> {
    if (ask.planState === "KNOWN") {
      if (!ask.freePublicNotice || noticeStood) return { free: freePlan, room: ask.room, readNow: false };
      setNoticeHeld(true);
      return null;
    }
    setCheckingPlan(press);
    const fresh = await ask.refreshRoom().catch(() => null);
    setCheckingPlan(null);
    const now = madeOfNow.current;
    if (madeOf.some((part, at) => part !== now.parts[at]) || (press === "start" && plan !== null && chosenPathsOf(plan) !== chosenPathsOf(now.plan))) {
      if (now.parts[0] === step && brought.every((part, at) => part === now.brought[at])) setChangedAtCheck(step);
      return null;
    }
    if (fresh === null) {
      setPlanUnknown(true);
      return null;
    }
    if (roomIsFree(fresh) && !noticeStood) {
      setNoticeHeld(true);
      return null;
    }
    return { free: roomIsFree(fresh), room: fresh, readNow: true };
  }

  /**
   * Task 76b, rule 3 (answers Q11, Q12): the press waits START_UNDO_MS on the map; the card (or step 1's question block, `card`)
   * is measured first, so the map's first card can fold out of it (choose-f19).
   */
  function beginPending(next: Omit<PendingSend, "sendsAt">, card: Element | null): void {
    foldPlan.current = { from: rectOf(card) };
    pendingSent.current = false;
    setTextFocused(false);
    setBoxFocused(false);
    setPendingPhase("COUNTING");
    setPending({ ...next, sendsAt: Date.now() + START_UNDO_MS });
  }

  /**
   * Task 76b, rule 4 (answer Q13): Undo (or Esc in the note) before the send: nothing is ever sent, the step comes back exactly
   * as it was (it was only kept in memory), the fold plays backwards from the map's first card, focus goes back to what was
   * pressed, and "Cancelled. Nothing more was used." shows for a few seconds.
   */
  function undoPending(): void {
    const waiting = pendingRef.current;
    if (waiting === null || pendingSent.current) return;
    foldPlan.current = { from: rectOf(pendingBox.current?.querySelector(".m4MapRoot")) };
    focusAfter.current = waiting.press;
    setPending(null);
    setUndone(true);
    if (undoneTimer.current !== null) clearTimeout(undoneTimer.current);
    undoneTimer.current = setTimeout(() => {
      undoneTimer.current = null;
      setUndone(false);
    }, DIG_CANCELLED_SHOWN_MS);
  }

  /**
   * What a send's outcome does to the page. STARTED: the map's page (true: the map stays until that page takes over). REFUSED or STOPPED:
   * the step as it was, with the refusal's line, or the one-company notice. `paths`: what the map shows now, handed to the map page.
   */
  function settleOutcome(outcome: V4AskOutcome, sending: PendingSend, handOver: V4StartHandOver | undefined,
    paths: ReturnType<typeof pendingPathsOf>): boolean {
    switch (outcome.kind) {
      case "STARTED": {
        // Task 76f (spec §3.7): the server puts the saved copy away from the list at Start, and removes it once the debate can go back in
        // line no more: until then the person may take the debate back, and the question is theirs again. So the page deletes nothing.
        // Task 76i (wait-f14): the question and the paths the map shows now go to the map page in this tab's memory only, so
        // they stay on screen while it checks the session and reads the debate for the first time.
        handOffStart({ runId: outcome.runId, questionLine: sending.line, paths, level, at: Date.now(),
          ...(outcome.expected === undefined ? {} : { expected: outcome.expected }) });
        // Task 76c (answer Q3): this entry is the started question's from now on (step 2's, or step 1's for its "Just
        // answer it"), so Back from the map never comes to a half-started ask. Not once the person has left the page.
        if (alive.current) {
          window.history.replaceState(withAskHistory(window.history.state, { step: "started", runId: outcome.runId }), "", "/debates");
        }
        // The question's try is the debate's from now on: the same words read again are another question.
        triedRef.current = null;
        heldTry.current = null;
        // Task 75d: no level in the map's address; the map shows the debate at the level it was asked at (its run read).
        go.push(`/debates/${encodeURIComponent(outcome.runId)}`);
        return true;
      }
      case "REFUSED": {
        if (outcome.startPathsStale === true) {
          start.markStale();
          setRefusalStart("STALE");
        } else if (outcome.startPathsNarrowed === true) {
          setRefusalStart("NARROWED");
        }
        setRefusal(outcome.message);
        // read-f17: one question already waits; while the room notice says so (sentence D), this line is not shown.
        setRefusalWaits(outcome.code === "ALREADY_WAITING");
        // ASK-5: a rewrite accepted before the refusal sticks for the next Start of the same text.
        const kept = outcome.acceptedQuestion;
        if (kept !== undefined && kept.trim().length > 0) setAccepted({ basis: sending.basis, text: kept });
        break;
      }
      case "STOPPED": {
        // ASK-5: the same for a rewrite accepted before the question check's screen opened.
        const kept = outcome.acceptedQuestion;
        if (kept !== undefined && kept.trim().length > 0) setAccepted({ basis: sending.basis, text: kept });
        // Only one company's AIs can be reached: the notice shows where the refusal would, with its two buttons; nothing else is said.
        if (outcome.oneCompany !== undefined) setOneCompany({ ask: outcome.oneCompany, sending, handOver, paths });
        break;
      }
    }
    return false;
  }

  /**
   * The Undo window is over. The note reads "Starting…" and Undo goes; step 2's hand-over is taken now (an AI first writes the
   * linked paths that have no words yet, and it waits for them: the note says so), then the ask. STARTED: the map's page.
   * REFUSED or STOPPED: the step back, unlocked, every pick kept, with the refusal's line (a stale reading marked).
   */
  async function sendPending(sending: PendingSend): Promise<void> {
    if (pendingRef.current !== sending || pendingSent.current) return;
    pendingSent.current = true;
    setPendingPhase("SENDING");
    try {
      let handOver: V4StartHandOver | undefined;
      if (sending.handsOver) {
        // Task 76f (saved-questions spec §3.7): the latest change goes to the account first (whatever it answers), then the ask
        // names the question the account keeps, which the server removes once it accepts the debate.
        await save.flush();
        if (sending.chosenBy === "PERSON" && start.plan !== null
          && (pathPlanToWrite(start.plan).length > 0 || start.plan.paths.some((path) => path.wording === "WRITING"))) setPendingPhase("WRITING");
        const forPurpose = sending.purposeLines?.answers?.some((answer) => purposeAsked.includes(answer.question)) === true;
        const handed = await start.handOver({ chosenBy: sending.chosenBy, questionLine: sending.line, forPurpose });
        setPendingPhase("SENDING");
        handOver = sending.carryOn ? { ...handed, carryOnToReport: true as const } : handed;
        const kept = savedIdRef.current;
        if (kept !== null) handOver = { ...handOver, savedQuestionId: kept };
      } else if (sending.press !== "quick") {
        // Step 2 with no start step: the line alone, as the card's hook hands it over then.
        handOver = { questionLine: sending.line, ownWords: [] };
      } else if (savedIdRef.current !== null && sending.basis === readLine) {
        // Review (wave 16; saved-questions spec §3.7, '"Just answer it" starts a debate too, so it removes the saved copy'): step
        // 1's press for the words whose step 2 the account keeps (after Back, unchanged) starts that question, so the ask names
        // it, as Start does; other words start another question and name none.
        await save.flush();
        const kept = savedIdRef.current;
        if (kept !== null) handOver = { questionLine: sending.line, ownWords: [], savedQuestionId: kept };
      }
      // The reading the page holds is of the line read at Next: step 2 always asks about it, step 1's press only while its words are that line.
      if (start.phase !== "OFF" && start.phase !== "IDLE" && (sending.press !== "quick" || sending.basis === readLine)) {
        handOver = { ...(handOver ?? { questionLine: sending.line, ownWords: [] }), readingRan: true };
      }
      // Which question it is: what was asked for it before Start is given to the debate. Step 1's press of other words starts another one.
      const question = sending.press !== "quick" || sending.basis === readLine ? questionIdOf(triedRef.current) : undefined;
      if (question !== undefined) handOver = { ...(handOver ?? { questionLine: sending.line, ownWords: [] }), beforeStartId: question };
      const outcome = await ask.submit(handOver?.questionLine ?? sending.line, sending.mode, "ask", null, sending.purposeLines, undefined, handOver,
        { noticeShown: sending.noticeShown });
      if (settleOutcome(outcome, sending, handOver, shownPendingPaths.current ?? [])) return; // the map stays until the map page takes over
      setNoticeHeld(outcome.kind === "STOPPED" && outcome.noticeNeeded === true);
    } catch {
      setRefusal(t(catalog, "v4.ask.failed"));
      setRefusalWaits(false);
    }
    if (pendingRef.current !== sending) return;
    focusAfter.current = sending.press;
    setPending(null);
    setPendingPhase("COUNTING");
  }

  /**
   * "Start with one company": the Start the server held for the one-company notice goes again at once, as it was sent, with the notice's
   * sign (its Undo window was already waited out); what comes back is settled as any send's. "Wait for the others" (`waitForOthers`): the
   * same, to wait until another company's AIs can be reached.
   */
  async function sendHeldAsk(waitForOthers: boolean): Promise<void> {
    const held = oneCompany;
    if (held === null || oneCompanyBusy || startFlight.current || pendingRef.current !== null) return;
    startFlight.current = true;
    setOneCompanyBusy(true);
    try {
      const outcome = await ask.submit(held.handOver?.questionLine ?? held.sending.line, held.sending.mode, "ask", null, held.sending.purposeLines,
        undefined, held.handOver, { oneCompany: held.ask, noticeShown: held.sending.noticeShown, ...(waitForOthers ? { waitForOthers: true as const } : {}) });
      setOneCompany(null);
      // Not started (refused again, or a screen took over): focus goes back to the button that was pressed, as after any refused Start;
      // held for the notice that the debate is public, it goes to that notice.
      if (settleOutcome(outcome, held.sending, held.handOver, held.paths)) return;
      if (outcome.kind === "STOPPED" && outcome.noticeNeeded === true) setNoticeHeld(true);
      else focusPressedSoon(held.sending.press);
    } catch {
      setOneCompany(null);
      setRefusal(t(catalog, "v4.ask.failed"));
      setRefusalWaits(false);
      focusPressedSoon(held.sending.press);
    } finally {
      startFlight.current = false;
      setOneCompanyBusy(false);
    }
  }
  /** The button a press came from, on its step (on a phone step 2's "Just answer it" sits in the Options sheet: Options, then Start). */
  function focusPressed(press: StartPress): void {
    const within = press === "quick" ? stepOne.current : stepTwo.current;
    const pressed = press === "quick" ? within?.querySelector<HTMLElement>(".a4AskJust")
      : press === "just" ? within?.querySelector<HTMLElement>(".a4StartBarJust") ?? within?.querySelector<HTMLElement>(".a4StartBarOptions")
        ?? within?.querySelector<HTMLElement>(".a4StartBarStart")
        : within?.querySelector<HTMLElement>(".a4StartBarStart");
    pressed?.focus();
  }
  /** The same, once the notice that held focus is gone and the button is pressable again. */
  function focusPressedSoon(press: StartPress): void {
    window.setTimeout(() => { if (alive.current) focusPressed(press); }, 0);
  }

  // Task 76b, rules 3 and 6: the press is sent at its time, by the page as it is then; leaving the page (unmounting) before it
  // clears the timer, so nothing is ever sent.
  const sendPendingNow = useRef(sendPending);
  sendPendingNow.current = sendPending;
  useEffect(() => {
    if (pending === null) return undefined;
    const sending = pending;
    const timer = setTimeout(() => { void sendPendingNow.current(sending); }, Math.max(0, sending.sendsAt - Date.now()));
    return () => clearTimeout(timer);
  }, [pending]);

  // choose-f19: once the switch is drawn (before the browser paints), the moving card folds from where the other one was: the
  // map's first card out of the card, or on Undo the card out of the first card; with less motion it switches at once and
  // takes the 1-second highlight. Then focus goes back to what was pressed, when the step is back.
  useBrowserLayoutEffect(() => {
    const fold = foldPlan.current;
    foldPlan.current = null;
    if (fold !== null) {
      const target = pendingShown ? pendingBox.current?.querySelector<HTMLElement>(".m4MapRoot") ?? null
        : step === "ask" ? stepOneQuestion.current : stepTwo.current?.querySelector<HTMLElement>(".a4AskCard") ?? null;
      if (target !== null && lessMotion()) {
        target.classList.add("v4Highlight");
        if (foldFlashTimer.current !== null) clearTimeout(foldFlashTimer.current);
        foldFlashTimer.current = setTimeout(() => {
          foldFlashTimer.current = null;
          target.classList.remove("v4Highlight");
        }, BOX_HIGHLIGHT_MS);
      } else if (target !== null) {
        foldFrom(target, fold.from);
      }
    }
    const press = focusAfter.current;
    focusAfter.current = null;
    if (pendingShown || press === null) return;
    const within = step === "ask" ? stepOne.current : stepTwo.current;
    // On a phone step 2's "Just answer it" is only in the Options sheet, which is shut again: Options is the way back to it
    // (keyboard audit round 4, A4).
    const pressed = press === "quick" ? within?.querySelector<HTMLElement>(".a4AskJust")
      : press === "just" ? within?.querySelector<HTMLElement>(".a4StartBarJust") ?? within?.querySelector<HTMLElement>(".a4StartBarOptions")
        ?? within?.querySelector<HTMLElement>(".a4StartBarStart")
        : within?.querySelector<HTMLElement>(".a4StartBarStart");
    pressed?.focus();
  }, [pendingShown]);

  /**
   * Step 1's "Just answer it": crisis help first (ask-f3), then nothing while it waits; the one-time consent (a no shows the
   * line under Next, ask-f8); a plan still unknown is read once more (read-f3); then its Undo window. Step 1 has
   * no card, so it sends the line alone, as a quick look, and the map says the AIs are choosing what to look into.
   */
  async function justAnswer(noticeStood?: boolean): Promise<void> {
    if (nextPressRef.current !== "IDLE") return;
    const inCrisis = helpFirstAt(trimmed);
    if (inCrisis === true || (inCrisis !== false && await inCrisis)) return;
    if (!longEnough || busy || quickTooLong || sessionUnknown || stepOneHeld) return;
    if (continuesStopped()) return;
    void pressQuick(noticeStood);
  }

  /**
   * V4 start step, Task 57g (the owner's 7 Nov answers: "if it stays the same, we need to use whatever was already generated and paid
   * for"): opened from the stopped page's "Change the question", the words left as they were (trimmed) continue that debate itself when
   * the server can: no consent, no reading, no charge here; its map starts the same Continue, with its Undo window. Next and step 1's
   * "Just answer it" alike (either would otherwise charge the same question twice). True: the page is on its way to the map.
   */
  function continuesStopped(): boolean {
    if (againRunId === null || again?.continuable !== true || !sameStoppedWords(trimmed, againQuestion)) return false;
    handOffContinue(againRunId, Date.now());
    go.push(`/debates/${encodeURIComponent(againRunId)}`);
    return true;
  }

  async function pressQuick(noticeStood: boolean = ask.freePublicNotice): Promise<void> {
    if (busy || startFlight.current || pendingRef.current !== null) return;
    startFlight.current = true;
    clearPressLines();
    try {
      // Task 70b (ask-f8): the one-time consent first, so a no shows the same line under Next (the ask page shows no other);
      // a yes is remembered, so the ask's own consent step passes at once.
      const agreed = await ask.ensureConsent().catch(() => false);
      setDeclinedAtNext(!agreed);
      if (!agreed) return;
      const known = await planAtPress("quick", noticeStood);
      if (known === null) return;
      beginPending({
        press: "quick", chosenBy: "AIS", mode: "quick", carryOn: false, line: quickLine, basis: plain, purposeLines: undefined,
        handsOver: false, topPaths: null, share: startPathsShareLine(stepOnePercentOf(known.room, known.free), known.free), noticeShown: noticeStood
      }, stepOneQuestion.current);
    } finally {
      startFlight.current = false;
    }
  }

  /**
   * Task 70b: Next. (1) One press at a time; (2) crisis words get the help screen, whatever their length and whatever greys the
   * button, and nothing else; (3) what greys Next stops its press too, so nothing is read or counted; (4) the one-time consent
   * before any reading: a no stays on step 1 with the line under Next (answer Q1, ask-f8); (5) "Reading…" once it is given, and
   * the line read is the words as R22 sends them; (6) step 2 (the effect below). "Show it again" and Enter press it the same way.
   */
  async function goOn(): Promise<void> {
    if (nextPressRef.current !== "IDLE" || startFlight.current) return;
    const inCrisis = helpFirstAt(trimmed);
    if (inCrisis === true || (inCrisis !== false && await inCrisis)) return;
    if (!longEnough || busy || sessionUnknown || stepOneHeld) return;
    if (continuesStopped()) return;
    setRefusal(null);
    setRefusalStart(null);
    setChangedAtCheck(null);
    setNextPress("CONSENT");
    const agreed = await ask.ensureConsent().catch(() => false);
    if (!agreed) {
      setNextPress("IDLE");
      setDeclinedAtNext(true);
      return;
    }
    setDeclinedAtNext(false);
    // The words step 2 holds already, or those of a question the account keeps: that one comes back with its paths, its answers and its
    // try, and no AI is asked again. The same question is the same words however they are spaced, and whatever their capitals unless the
    // very words are kept as a question of their own.
    const heldAlready = readLine !== null && sameWords(readLine) === sameWords(plain);
    // Step 2 as this page holds it has no paths, though more may have come or can be asked for: the copy the account keeps says which. So
    // too while the page only hears a reading: this press asks for it, and it goes at a person's own pace from here on.
    const unfinished = heldAlready && savedIdRef.current !== null && (start.onlyHears?.() === true || (start.phase === "NONE"
      && (restored !== null || start.noneReason === "TRANSPORT" || start.noneReason === "DEADLINE" || start.noneReason === "DRAINING")));
    let sameButCapitals = false;
    if (!heldAlready || unfinished) {
      // The first request of this press: with a sign-in that has ended it asks for one over the page, and looks once more after it.
      const pressedAtMs = Date.now();
      let looks = 0;
      const found = await throughSignIn(() => { looks += 1; return keptQuestionOf(plain, unfinished); }).catch(() =>
        signInWasDeclinedSince(pressedAtMs) ? "DECLINED" as const : null);
      if (!alive.current) return;
      // Not signed in again: nothing is read, and step 1 stays as it was. Signed in, the account can say whether it has agreed.
      if (found === "DECLINED" || (looks > 1 && !await ask.ensureConsent().catch(() => false))) {
        setNextPress("IDLE");
        setDeclinedAtNext(found !== "DECLINED");
        return;
      }
      if (!alive.current) return;
      sameButCapitals = found === "HELD";
      if (found !== null && found !== "HELD") {
        const opened = await openSaved(found, "NEXT", plain);
        if (!alive.current) return;
        if (opened === "OPENED" || opened === "HELP") {
          setNextPress("IDLE");
          return;
        }
      }
    }
    // Its clarifying questions had not come when it was picked up: this press asks for them.
    if (heldAlready && restored !== null && restored.clarify === null) setClarifyGoOn("ASK");
    if (sameButCapitals && readLine !== null) setBox((current) => inTheirCapitals(current, readLine, plain));
    setConsented(true);
    pressedLine.current = heldAlready || sameButCapitals ? readLine : plain;
    setNextPress("READING");
  }

  /**
   * The question the account keeps for these words, read; HELD: the one step 2 holds, in other capitals; null: none, or it could not be
   * told in time (they are then read as new words). It fails only when the sign-in has ended (goOn asks for it). The very words win over
   * the same ones in other capitals. The list names each question by the first line of its box, so those whose title is these
   * words are read first; then the few newest others, whose box the person may have changed since. `held`: only the
   * copy of the question step 2 holds.
   */
  async function keptQuestionOf(line: string, held: boolean): Promise<SavedQuestionRead | "HELD" | null> {
    const words = closedWords(line);
    const holds = readLine !== null && closedWords(readLine) === words ? "HELD" as const : null;
    if (!listOffered) return holds;
    const title = closedWords(line.split(/\r\n|[\n\r]/u)[0] ?? "").slice(0, SAVED_QUESTION_LIMITS.titleMaxChars);
    const readIfSame = async (id: string): Promise<SavedQuestionRead | null> => {
      const read = await contractClient.readSavedQuestion(id).catch((failure: unknown) => {
        if (signInHasEnded(failure)) throw failure;
        return null;
      });
      if (read === null || !SavedQuestionDocSchema.safeParse(read.doc).success) return null;
      const kept = keptOfSaved(read.doc as SavedQuestionDoc);
      return kept !== null && closedWords(keptLineOf(kept)) === words ? read : null;
    };
    const exact = (read: SavedQuestionRead): boolean => {
      const kept = keptOfSaved(read.doc as SavedQuestionDoc);
      return kept !== null && sameWords(keptLineOf(kept)) === sameWords(line);
    };
    const look = async (): Promise<SavedQuestionRead | "HELD" | null> => {
      // What this page holds of the question before goes to the account first, so nothing of it is left behind.
      await save.flush();
      if (held) return savedIdRef.current === null ? null : await readIfSame(savedIdRef.current);
      const listed = (await contractClient.listSavedQuestions()).questions
        .filter((one) => one.id !== savedIdRef.current && !waitingDeletes.some((waiting) => waiting.item.id === one.id));
      const titled = listed.filter((one) => closedWords(one.question).slice(0, SAVED_QUESTION_LIMITS.titleMaxChars) === title);
      let inOtherCapitals: SavedQuestionRead | null = null;
      for (const one of titled) {
        const same = await readIfSame(one.id);
        if (same !== null && exact(same)) return same;
        inOtherCapitals ??= same;
      }
      const others = listed.filter((one) => !titled.includes(one)).slice(0, SAVED_QUESTION_LIMITS.shown);
      const same = (await Promise.all(others.map((one) => readIfSame(one.id)))).filter((one) => one !== null);
      return same.find(exact) ?? holds ?? inOtherCapitals ?? same[0] ?? null;
    };
    let limit: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([look(), new Promise<typeof holds>((resolve) => { limit = setTimeout(() => { resolve(holds); }, KEPT_LOOK_MS); })]);
    } catch (failure) {
      if (signInHasEnded(failure)) throw failure;
      return holds;
    } finally {
      clearTimeout(limit);
    }
  }

  // (5)-(6), once "Reading…" is on the button: the same line as the one read before (Back, then Next with the same words) brings
  // step 2 back as it was, its box, answers and reading; another starts a fresh box, and the clarifying questions and the lists
  // read the new line (read-d2). A stale reading read again with the same words is Task 71's.
  useEffect(() => {
    if (nextPress !== "READING") return;
    const line = pressedLine.current;
    pressedLine.current = null;
    const copy = copyToReadAnew.current;
    copyToReadAnew.current = null;
    if (line !== null && line !== readLine) {
      // Another question: the one before stays kept as it is, and this one gets a copy and a try of its own (or goes on under those it has).
      takeQuestion(copy === null ? null : { ...copy, page: null });
      const before = heldTry.current;
      setTried(before === null || closedWords(before.words) !== closedWords(line) ? { id: crypto.randomUUID(), at: Date.now() }
        : { id: before.tried.id, at: before.tried.at > Date.now() - START_JOIN_WITHIN_MS && before.tried.at <= Date.now() ? before.tried.at : Date.now() });
      setClarifyGoOn(null);
      setReadLine(line);
      setBox(boxOf(line));
      // Task 76: a new reading has no rewrite in force, no card swap to undo and no folded answers. Task 76e: nor a kept step 2.
      setRewriteLine(null);
      swapWords.current = null;
      setAnswersFolded(false);
      setRestored(null);
      setOwnBox(false);
    } else if (triedRef.current === null) {
      // The words of a question that was started: a question of its own from here on, never under the started debate's try.
      setTried({ id: crypto.randomUUID(), at: Date.now() });
    } else if (start.phase === "STALE") {
      // The same question read anew: the same try, its AIs asked now.
      setTried({ id: triedRef.current.id, at: Date.now() });
    }
    heldTry.current = null;
    setStep("read");
    setNextPress("IDLE");
    // Task 76c (read-f2, answer Q3): step 1's entry keeps the words read, and step 2 gets an entry of its own; the address
    // says only that it is step 2. A started question's line belongs to the question before.
    const words = line ?? readLine;
    if (words !== null) {
      // The try goes into step 2's entry alone: Start turns that one into the debate's, and the one behind it must not bring the try back.
      window.history.replaceState(withAskHistory(window.history.state, { step: "ask", words }), "");
      pushStepTwo(words);
    }
    setStartedRun(null);
  }, [nextPress, readLine, setNextPress]);
  /** The try as this tab's entries hold it, beside the words it is of. */
  function triedEntry(): Readonly<{ tried?: V4StartTry }> {
    return triedRef.current === null ? {} : { tried: triedRef.current };
  }

  /**
   * Task 76c: step 2 to step 1 by the page's own Back (and the screens that lead back with "Edit my question"): step 1 at once,
   * and the tab goes back to step 1's entry too, so the history and the page agree and Forward brings step 2 back as held.
   */
  function toStepOne(): void {
    setStep("ask");
    if (askHistoryOf(window.history.state)?.step === "read") window.history.back();
  }

  /**
   * ask-f17: on a computer, Enter in the step-1 box presses Next, exactly as the button does (greyed: nothing, unless crisis
   * words); Shift+Enter, a phone, and a word still being composed keep the box's own new line. No hint.
   */
  function pressOnEnter(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key !== "Enter" || event.shiftKey) return;
    if (event.nativeEvent.isComposing || event.keyCode === 229 || coarsePointer.current) return;
    event.preventDefault();
    if (signedOut) {
      signInNext.current?.click();
      return;
    }
    void goOn();
  }

  /**
   * Sets or clears one question's answer, keeping them in the order the questions are shown (so the sentences read in that order).
   * Task 76 (read-d3): the box follows (boxWithAnswers); a tapped answer's sentence flies from its button into the box (the
   * "fly-in" move), or, with less motion, the box is highlighted for a second.
   */
  function answerQuestion(question: ClarifyQuestion, next: V4GoalAnswer | null, from?: HTMLElement) {
    const others = goal.answers.filter((given) => given.question !== question.text);
    // Intent first (Task 4): an answer to the outcome question carries its marks (withOutcomeMarks).
    const answers = next === null ? others : [...others, withOutcomeMarks(question, next)];
    const place = (given: V4GoalAnswer): number => questions.findIndex((shown) => shown.text === given.question);
    setGoal({ ...goal, answers: [...answers].sort((a, b) => place(a) - place(b)) });
    // Task 76g: an answer the person changes is theirs now; no sentence is held for its question any more.
    if (held.has(question.text)) setHeld((current) => withoutHeld(current, [question.text]));
    if (next === null || next.other || from === undefined) return;
    // Design Document v2 (16b): while the sentence stands where the box was, the answer shows in the sentence itself; nothing
    // flies to a box that is not on screen, and nothing brings the box out to be highlighted.
    if (boxField.current === null) return;
    const sentence = answerSentence(next, [question]);
    if (sentence === null || flyAnswer(from, boxField.current, sentence)) return;
    if (boxFlashTimer.current !== null) clearTimeout(boxFlashTimer.current);
    setBoxFlash(true);
    boxFlashTimer.current = setTimeout(() => {
      boxFlashTimer.current = null;
      setBoxFlash(false);
    }, BOX_HIGHLIGHT_MS);
  }

  // Task 76 (ask-f3): crisis words in the box or in the person's own path words keep Start and "Just answer it" pressable, for
  // the help screen alone (the same texts the press screens first).
  const ownPathWords = useMemo(() => plan === null ? [] : pathPlanOwnWords(plan), [plan]);
  const helpFirstTwo = (boxWords.length > 0 && boxCrisis) || ownPathWords.some((words) => ask.flagsCrisis(words));
  const carryOnOffered = CARRY_ON_BUILT && startRoom !== null;

  // Task 76 (spec §2 item 6; answers Q8, Q10; read-f17): what Start can do now. PATHS_COMING while the AIs read; OFFLINE;
  // BLOCKED on a used-up quota, a refusal, a stale reading, more paths than the plan allows, none ticked, sentence D, or a box
  // Start cannot send (too short, too long); else READY. CHECKING_PLAN while a press reads a plan still unknown; through the
  // Undo window and the send the map stands in the bar's place (its note says "Starting…" and the written-path wait).
  const barState: StartBarState = checkingPlan === "start" || checkingPlan === "just" ? "CHECKING_PLAN"
    : !start.online ? "OFFLINE"
      : !start.startReady && PATHS_COMING_PHASES.has(start.phase) ? "PATHS_COMING"
        : !start.startReady || start.narrowedTo !== null || noneTicked || waitingShown || !boxLongEnough || tooLong ? "BLOCKED"
          : "READY";

  /**
   * Start's purpose lines: the person's answers (an answer to the care question marked `cares`, one to the outcome question with
   * its marks), then the assumptions (Design Document v2, 16b: those the sentence still shows, while it is on screen; the last lines here
   * say which of them stay behind). Intent
   * first (plan 2026-12-21, Task 4): the outcome question's own assumed answer goes first among them whenever that question is
   * unanswered, whether or not the sentence shows (outcomeAssumedAnswerOf; the sentence's stretch for it is then not sent again),
   * and the reply's `harm` mark rides lines that have something to carry it. Intent first (Task 8): the assumptions are the server's
   * own reading of the reply (assumedAnswersLeft over assumedPurposeAnswersOf), so a person who changes nothing sends exactly the
   * answers the server assumes for them. Task 4b: once the paths were asked for (`writtenFor`), an assumption goes only when its question was
   * among the answers they were asked for with. Any other is on screen but stays behind until the person ticks it: one in questions that came
   * later, or one the sentence shows again after the paths were asked for from the person's own box.
   */
  function startPurposeLines(): PurposeLines | undefined {
    const reply = clarifyReplyShown !== null && shown.seen?.reply === clarifyReplyShown ? clarifyReplyShown : null;
    const lines = withAssumedAnswers(purposeLinesOfGoal(goal, caresAsked), assumedAnswersLeft(reply, goal, !boxStands, writtenFor));
    return lines !== undefined && reply?.source === "AI" && reply.harm === true ? { ...lines, harm: true } : lines;
  }
  const askForThing = purposeLinesAskForResult(startPurposeLines());
  useEffect(() => { setLinesAskForThing(askForThing); }, [askForThing]);

  /**
   * Task 76: step 2's Start ("PERSON") and its "Just answer it" ("AIS"). Task 76b's rules: (1) crisis words in the box or the
   * person's own path words open the help screen, whatever the bar says (ask-f3), and nothing waits; then only from READY;
   * (2) the consent is ensured again (a no shows the declined line above the bar, ask-f8); (2b) a plan still unknown is read
   * once more (read-f3); a read naming Free while more paths are chosen than Free allows leaves nothing waiting: the narrowed
   * line shows and the press waits until the paths fit (never a silent drop; Thorough simply goes as a quick look; intent first,
   * Task 4: Free answers every question, so its answers never hold the press);
   * (3) the Undo window, with the map (sendPending above takes the hand-over at the send).
   * `noticeStood`: whether the notice that the debate is public was on the page at the person's own press ("Just answer it" may wait
   * for the lists before it comes here); when it was not and is due now, the press stops for it.
   */
  async function pressStart(chosenBy: "PERSON" | "AIS", noticeStood: boolean = ask.freePublicNotice): Promise<void> {
    if (busy || startFlight.current || pendingRef.current !== null) return;
    const line = sentLine;
    const inCrisis = ask.offerCrisisHelp([line, ...ownPathWords]);
    if (inCrisis === true || (inCrisis !== false && await inCrisis)) return;
    if (barState !== "READY") return;
    // A joined path the person left without a title or a question: its box takes the focus and says so, and nothing waits.
    const empty = chosenBy === "PERSON" && plan !== null ? pathPlanEmptyJoined(plan) : null;
    setEmptyJoined(empty);
    if (empty !== null) return;
    const press: StartPress = chosenBy === "PERSON" ? "start" : "just";
    startFlight.current = true;
    // The declined line stays until the consent is given, as step 1's does: its "Show it again" is what opens the consent
    // screen, which gives focus back to it after another no (keyboard audit round 4, A2).
    const declinedBefore = declinedAtStart;
    clearPressLines();
    setDeclinedAtStart(declinedBefore);
    setRefusalStart(null);
    try {
      const agreed = await ask.ensureConsent().catch(() => false);
      if (!agreed) {
        setDeclinedAtStart(chosenBy);
        return;
      }
      setDeclinedAtStart(null);
      const known = await planAtPress(press, noticeStood);
      if (known === null) return;
      const free = known.free;
      // The paths were chosen while the plan was unknown (no cap shown): over Free's, they wait for the person, never dropped.
      if (known.readNow && free && chosenBy === "PERSON" && (plan?.paths.length ?? 0) > PATH_PLAN_LIMITS.freePathsMax) return;
      const menu = start.menu;
      // What the page holds goes with Start (the paths, the saved question, the box for the report), also when the room was first read at
      // this press, or its reads failed: a site that offers no paths any more refuses them (START_PATHS_STALE), and the person is told;
      // they are never left out in silence.
      const handsOver = startRoom !== null || plan !== null || known.room?.start_step !== undefined;
      beginPending({
        press, chosenBy, mode, carryOn: CARRY_ON_BUILT && handsOver && carryOn, line, basis: boxWords,
        // Design Document v2 (16b; owner answer of 17 Nov 2026): while the sentence is on screen, each assumption left unchanged goes
        // with the answers, marked as assumed; with the person's own words in its place (boxStands), none does.
        // Intent first (plan 2026-12-21, Task 4): the outcome question's own assumed answer always goes while it is unanswered,
        // first among the assumptions, and the reply's `harm` mark rides the lines (never lines of its own).
        purposeLines: startPurposeLines(),
        handsOver,
        topPaths: chosenBy === "AIS" && start.phase === "READY" && menu !== null ? pathPlanFromMenu(menu.menu, start.width, free) : null,
        share: startPathsShareLine(start.sharePercent, free), noticeShown: noticeStood
      }, stepTwo.current?.querySelector(".a4AskCard") ?? null);
    } finally {
      startFlight.current = false;
    }
  }

  // The page was left for a sign-in with Google while a Start was on its way, and is back: the step opens as it was (the paths, the box and the
  // answers, also a change the account had not kept yet), and the same button is pressed again.
  const [pressAgainAs, setPressAgainAs] = useState<StartAside["press"] | null>(null);
  const pickUpAgain = useRef<string | null>(null);
  const noticeStoodAtPress = useRef(false);
  async function backToStart(left: StartAside, goes: boolean): Promise<void> {
    const readAt = READING_LEVELS.find((one) => one === left.level);
    if (readAt !== undefined) setLevel(readAt);
    noticeStoodAtPress.current = left.noticeShown === true;
    if (left.press === "quick" || left.press === "next" || left.press === "pickUp") {
      setStartedRun(null);
      setQuestion(left.words);
      pickUpAgain.current = left.press === "pickUp" ? left.savedId : null;
      if (goes) setPressAgainAs(left.press);
      return;
    }
    const checked = SavedQuestionDocSchema.safeParse(left.doc);
    const held = checked.success ? keptOfSaved(left.doc as SavedQuestionDoc) : null;
    const copy = held === null || left.savedId === null ? null : await contractClient.readSavedQuestion(left.savedId).catch(() => null);
    if (!alive.current) return;
    if (!checked.success || held === null) {
      setQuestion(left.words);
      signInTripNotSent();
      return;
    }
    const words = keptLineOf(held);
    const keptTry = held.tried ?? { id: crypto.randomUUID(), at: 0 };
    const signed = checked.data.reading;
    setTried(keptTry);
    heldTry.current = null;
    setSavedExtras({ ref: signed.check.ref, language: signed.language ?? null, seats: signed.seats ?? null });
    // What the page holds now is a change to send to the copy the account keeps, or its first save.
    takeQuestion(copy === null ? null : { id: copy.id, revision: copy.revision, page: null });
    // Questions that had not come when the page was left may still be on their way, or in the copy by now: the page listens again, and asks no AI.
    setClarifyGoOn(held.clarify === null ? "JOIN" : null);
    window.history.replaceState(withAskHistory(window.history.state, { step: "read", words, ...(copy === null ? {} : { savedId: copy.id }), tried: keptTry }), "",
      stepTwoAddress(window.location.search));
    // The paths were not written: the step opens as before the press for them, and asked again the server gives what it has of them already.
    restoreStepTwo(left.press === "paths" || left.press === "justPaths" ? { ...held, listsAsked: false, listsFor: null } : held);
    if (goes) setPressAgainAs(left.press);
  }
  /**
   * The press before Start that is on its way now. The words of joined paths, and where a path of the person's own fits, belong to the card as
   * it stands: they cannot be asked for again from the kept step, so the page is not left for them.
   */
  function readPressAside(): ReturnType<Carry> {
    const aside = (press: ReadPress, savedId: string | null, doc: SavedQuestionDoc | null): ReturnType<Carry> => {
      const left: StartAside = { press, words: question, level, savedId, doc, noticeShown: press === "justPaths" && justNoticeStood.current };
      return { for: "REQUEST", data: left };
    };
    if (pickingUp.current !== null) return aside("pickUp", pickingUp.current, null);
    if (nextPressRef.current !== "IDLE" || (step === "read" && start.phase === "CHECKING")) return aside("next", null, null);
    if (step !== "read") return null;
    const paths = start.phase === "READING" || start.phase === "MERGING";
    if (writingKeys.length > 0 || ((paths || start.writingAgain) && savedDoc === null)) return "STAYS";
    if (paths) return aside(justAfterLists === null ? "paths" : "justPaths", savedIdRef.current, savedDoc);
    return start.writingAgain ? aside("pathsAgain", savedIdRef.current, savedDoc) : null;
  }
  useSignInTrip("start", {
    carry: () => {
      const sending = pendingRef.current ?? (oneCompanyBusy ? oneCompany?.sending ?? null : null);
      if (sending === null) return readPressAside();
      if (sending.press !== "quick" && savedDoc === null) return "STAYS";
      const left: StartAside = { press: sending.press, words: question, level, savedId: savedIdRef.current, doc: sending.press === "quick" ? null : savedDoc,
        noticeShown: sending.noticeShown };
      return { for: "START", data: left };
    },
    ready: session === "IN" && reopening === null && ask.planState !== "LOADING" && pending === null,
    putBack: (data, goes) => {
      backFromSignIn.current = true;
      void backToStart(data as StartAside, goes);
    }
  });
  useEffect(() => {
    if (pressAgainAs === null) return;
    const again: Readonly<Record<StartAside["press"], Readonly<{ ready: boolean; press: () => unknown }>>> = {
      quick: { ready: step === "ask" && !justGreyed, press: () => justAnswer(noticeStoodAtPress.current) },
      next: { ready: step === "ask" && !nextGreyed, press: () => goOn() },
      pickUp: { ready: onStepOne && listOffered && pickUpAgain.current !== null, press: () => pickUp(pickUpAgain.current!) },
      paths: { ready: justWaitsOnLists, press: () => showPaths() },
      justPaths: { ready: justWaitsOnLists, press: () => pressJustAnswer(noticeStoodAtPress.current) },
      pathsAgain: { ready: step === "read" && start.answersChanged && !start.writingAgain, press: () => { start.writeAgain(); } },
      start: { ready: step === "read" && barState === "READY" && !busy, press: () => pressStart("PERSON", noticeStoodAtPress.current) },
      just: { ready: step === "read" && barState === "READY" && !busy, press: () => pressStart("AIS", noticeStoodAtPress.current) }
    };
    if (!again[pressAgainAs].ready) return;
    setPressAgainAs(null);
    void again[pressAgainAs].press();
  });
  useEffect(() => {
    if (pressAgainAs === null) return undefined;
    // Its button stays greyed for a reason the page shows: the person presses it when they can.
    const timer = setTimeout(() => {
      setPressAgainAs(null);
      signInTripNotSent();
    }, PRESSED_AGAIN_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [pressAgainAs]);
  /**
   * Intent first (plan 2026-12-21, Task 7; spec §5 step 2): "Show me the paths" asks for the lists, posted with the box as it stands
   * now and every answer Start would send (useStartPaths' requestLists). Crisis words in the box open the help screen instead, and
   * nothing is asked (the same rule as Start's, ask-f3).
   */
  async function showPaths(): Promise<void> {
    const inCrisis = ask.offerCrisisHelp([boxWords]);
    if (inCrisis === true || (inCrisis !== false && await inCrisis)) return;
    // Task 7 review: the button goes with the press; focus then goes to step 2's heading (below), not to the page's body.
    focusAfterShow.current = true;
    askLists();
  }
  /** The lists asked at a press; the try's time is this press's, since the server remembers their reading from here, not from Next. */
  function askLists(): void {
    if (triedRef.current !== null) setTried({ id: triedRef.current.id, at: Date.now() });
    start.requestLists();
  }
  const focusAfterShow = useRef(false);
  useBrowserLayoutEffect(() => {
    if (!focusAfterShow.current || start.phase === "CHECKED") return;
    focusAfterShow.current = false;
    if (step === "read" && focusIsLost()) readHeading.current?.focus();
  }, [start.phase]);
  // Pressable for a box Start could send, or for the help screen alone.
  const showPathsReady = boxCrisis || (boxLongEnough && !tooLong);
  // Intent first (Task 7): step 2's "Just answer it" before any list asks for the lists itself, and goes as soon as Start could (the
  // menu landed, or none came and Start works without it); a refusal, a stale reading, Back or any other end lets the press go.
  // Task 7 review: while the clarifying questions are still coming, the press waits for them (their assumed answers go with the
  // lists); a clarifying call that fails or runs out of time ends the wait too, and the lists then go with no answers.
  // Task 8 review: the press is WAITING (for the clarifying questions) or ASKED (the lists were asked once, for this press). A
  // lists call is only ever asked by a press, once: a refusal or any end that brings the reading back to CHECKED lets the press go,
  // so nothing asks the lists again by itself.
  const [justAfterLists, setJustAfterLists] = useState<"WAITING" | "ASKED" | null>(null);
  /** Whether the notice that the debate is public was on the page at that press. */
  const justNoticeStood = useRef(false);
  const justWaitsOnLists = step === "read" && start.phase === "CHECKED" && start.online && !helpFirstTwo && showPathsReady && !waitingShown;
  // Task 4b: the press waits as long as the button for the paths does (15 s, the server's setting), and then goes without them.
  const justAsksLists = justWaitsOnLists && clarify.mayGoOn;
  async function pressJustAnswer(noticeStood: boolean = ask.freePublicNotice): Promise<void> {
    if (justWaitsOnLists) {
      // Final review A6: crisis words in the box open the help screen first and nothing is asked, as "Show me the paths" does
      // (the keystroke-time test that greys nothing may not tell yet, while the check's patterns are still compiling).
      const inCrisis = ask.offerCrisisHelp([boxWords]);
      if (inCrisis === true || (inCrisis !== false && await inCrisis)) return;
      justNoticeStood.current = noticeStood;
      if (justAsksLists) askLists();
      setJustAfterLists(justAsksLists ? "ASKED" : "WAITING");
      return;
    }
    void pressStart("AIS", noticeStood);
  }
  useEffect(() => {
    if (justAfterLists === null) return;
    // The person was asked to sign in for the paths and did not: the press is over, and Start is not sent in its place.
    if (step === "read" && start.noneLine === "SIGNED_OUT") {
      setJustAfterLists(null);
      return;
    }
    if (step === "read" && barState === "READY") {
      setJustAfterLists(null);
      void pressStart("AIS", justNoticeStood.current);
      return;
    }
    if (justAfterLists === "WAITING" && justWaitsOnLists) {
      if (justAsksLists) {
        askLists();
        setJustAfterLists("ASKED");
      }
      return;
    }
    if (justAfterLists === "ASKED" && step === "read" && start.refusal === null && (start.phase === "READING" || start.phase === "MERGING")) return;
    setJustAfterLists(null);
  }, [justAfterLists, barState, start.phase, start.noneLine, start.refusal, step, justWaitsOnLists, justAsksLists]);
  // "Paths coming…" is said only once somebody asked for paths: "Show me the paths", or "Just answer it", which asks for them itself.
  // Before that nothing is on its way, so the bar's button is "Show me the paths" too, pressable when the one under the questions is.
  const pathsNotAsked = barState === "PATHS_COMING" && BEFORE_LISTS_PHASES.has(start.phase) && start.listsFor === null && justAfterLists === null;
  const barShows: StartBarState = !pathsNotAsked ? barState
    : start.phase === "CHECKED" && clarify.mayGoOn && showPathsReady ? "SHOW_PATHS" : "SHOW_PATHS_WAIT";

  // Answer Q8: once the paths fit the site's new widest again, the narrowed refusal has nothing more to say.
  const wasNarrowed = useRef(false);
  useEffect(() => {
    if (start.narrowedTo !== null) {
      wasNarrowed.current = true;
      return;
    }
    if (!wasNarrowed.current) return;
    wasNarrowed.current = false;
    if (refusalStart !== "NARROWED") return;
    setRefusal(null);
    setRefusalStart(null);
  }, [start.narrowedTo, refusalStart]);

  // Task 76 (ask-f7): the language offer of Next is answered by its own pop-up, whose way back reads "Edit my question" and
  // leads to step 1 with the words untouched (the offer comes back on Next with the same words). Use: the rewrite goes in the
  // box (the answers' sentences stay under it) and the lists read it; Keep: the person's words are read as they are.
  const pageLocale: LocaleCode = isLocale(locale) ? locale : "en";
  const languageAtNext = useQuestionLanguageChoice({ catalog: newDebateCatalog, locale: pageLocale, backLabel: t(catalog, "v4.ask.editMyQuestion") });
  const offerAtNext = step === "read" ? start.languageOffer : null;
  const offerShown = useRef<QuestionLanguageOffer | null>(null);
  useEffect(() => {
    if (offerAtNext === null) {
      offerShown.current = null;
      return;
    }
    if (offerShown.current === offerAtNext) return;
    offerShown.current = offerAtNext;
    const offer = offerAtNext;
    void languageAtNext.ensureChoice(offer).then((answer) => {
      if (answer === "EDIT") {
        offerShown.current = null;
        toStepOne();
        return;
      }
      if (answer === "USE") {
        setRewriteLine(offer.proposed_question);
        setAccepted(null);
        setBox((current) => boxOwnWords(current, offer.proposed_question));
      }
      start.chooseLanguage(answer === "USE" ? "USE_REWRITE" : "KEEP_MINE");
    });
  }, [offerAtNext]);

  // Task 76 (ask-f7): the check's refusal from the lists stream opens the check's own screen once, with "Edit my question";
  // closing it (or the help numbers it may lead to) returns to step 1 with the words untouched.
  const refusalAtNext = useQuestionRefusal({ catalog: homeCatalog, locale, countryHint: crisisCountryHint, backLabel: t(catalog, "v4.ask.editMyQuestion"),
    // The check at Next refused details that could identify a person in a Free question (which goes public): the screen says so in its
    // own lines, with the wording the check offered instead, which goes into step 1's question (the screen's close leads back there).
    linesFor: personalDetailsLinesFor(catalog),
    alternativeFor: (refusal, dig) => !isPersonalDetailsRefusal(refusal) ? null
      : { ...personalDetailsAlternativeWords(catalog, dig), use: (text) => { setQuestion(text); focusAfterScreen(questionField); } } });
  // Intent first (Task 8): the lists call's own refusal of the question with its answers (at CHECKED after the first press, at READY
  // after "write again") opens the same screen, and closing it leaves the person on step 2 with everything kept, to change an
  // answer and ask again.
  const streamRefusal = step === "read" && start.refusal !== null
    && (start.phase === "REFUSED" || start.phase === "CHECKED" || start.phase === "READY") ? start.refusal : null;
  const refusalShown = useRef<unknown>(null);
  const refusalFromStream = useRef(false);
  useEffect(() => {
    if (streamRefusal === null || refusalShown.current === streamRefusal) return;
    refusalShown.current = streamRefusal;
    if (refusalAtNext.offer(streamRefusal) && start.phase === "REFUSED") refusalFromStream.current = true;
  }, [streamRefusal]);
  const refusalAtNextOpen = refusalAtNext.dialog !== null;
  useEffect(() => {
    if (refusalAtNextOpen || !refusalFromStream.current) return;
    refusalFromStream.current = false;
    toStepOne();
  }, [refusalAtNextOpen]);

  /**
   * Task 76 (ask-f13): "Use my words instead". The person's own words come back and are read fresh (KEEP_MINE, the hook's
   * one lists post), with new clarifying questions; the rewrite's answers leave the box and are dropped; lines the person
   * typed into the box themselves stay under the original words (ruling: they are the person's words too). Task 76g: a fresh
   * reading, so the rewrite's questions, kept blocks and set-aside lines go too (nothing is carried across).
   */
  function keepOwnWords(): void {
    const words = start.keepMyWords();
    if (words === null) return;
    swapWords.current = null;
    setRewriteLine(null);
    setOwnBox(false);
    // Task 76e: a fresh reading, so a restored step 2's questions are not seeded any more.
    setRestored(null);
    setAccepted(null);
    setAnswersFolded(false);
    setGoal((current) => ({ ...current, answers: [] }));
    setShown(NOTHING_SHOWN);
    setHeld(NO_HELD);
    setReadLine(words);
    setBox((current) => boxOwnWords(current.placed.reduce((emptied, placed) => boxRemove(emptied, placed.key), current), words));
    // The same question read anew: its try stays, and its AIs are asked now.
    if (triedRef.current !== null) setTried({ id: triedRef.current.id, at: Date.now() });
  }

  /**
   * Task 76e (owner answers Q8 and S1 A; saved-questions spec §3.5; read-f3, read-f23): the restore, which Task 76f calls with the
   * account's copy (Pick up, and a reload on step 2). Step 2 opens exactly as kept: the box, the answers, the clarifying questions
   * as shown (no clarifying call; drawn at once), the reading with its menu, lists and plan (no lists post, no merge; a path still
   * being written takes its joined words), How wide, Quick look or Thorough and the carry-on tick. Step 1 holds the person's words,
   * so Back finds them and "Your paths are kept". The room is read fresh, so a site that now allows fewer paths shows the narrowed
   * line and Start waits until the person combines or removes down to it. Nothing is written to the tab's history here (Task 76f
   * writes its entry). False, and nothing changes, for a kept step 2 the page cannot read (the page then follows Task 76c's rule).
   */
  function restoreStepTwo(given: unknown): boolean {
    const kept = startKeptOf(given);
    if (kept === null) return false;
    const words = keptLineOf(kept);
    const rewrite = kept.check.original_question_line === undefined ? null : kept.readLine;
    setRestored(kept);
    setQuestion(words);
    setReadLine(words);
    setRewriteLine(rewrite);
    setAccepted(null);
    swapWords.current = kept.plan.questionSwap?.original ?? null;
    setAnswersFolded(false);
    setOwnBox(false);
    setBox(kept.box);
    setGoal(kept.sentGoal);
    setHeld(heldOfKept(kept.box, kept.sentGoal));
    setShown(NOTHING_SHOWN);
    setMode(kept.mode);
    setCarryOn(kept.carryOn);
    setConsented(true);
    clearPressLines();
    setRefusalStart(null);
    setDeclinedAtNext(false);
    setStartedRun(null);
    setStep("read");
    // Review (wave 16): read through the update check, so a read that fails keeps the room before it (and the card with it).
    site.readAgain();
    return true;
  }
  // Task 76e: a kept step 2 handed to the page opens at once, before the browser paints.
  useBrowserLayoutEffect(() => {
    if (keptAtOpen !== null) restoreStepTwo(keptAtOpen);
  }, []);

  /**
   * Task 76f (saved-questions spec §3.5, §3.10): a saved question as Pick up and a reload get it. Its document is checked
   * (SavedQuestionDocSchema) and read into a kept step 2 (another version, or one the page cannot read: UNREADABLE); crisis words
   * in the person's own words open the help screen instead (HELP); else step 2 opens through the restore above, with the level it
   * was read at, the check's language and seats, the id and revision the account answered, and, when the reading no longer
   * verifies (NEEDS_READING), marked to be read again (Back, then Next). Pick up puts step 1's entry behind step 2's (`push`);
   * a reload is already on step 2's entry. A reading that had not finished goes on from where it was (startGoOnOf). `by`: how the person
   * came to it. Only Next with its words ("NEXT", `typed` as the person typed them) asks for what is missing, and only for that; a reload
   * and Pick up ask no AI.
   */
  async function openSaved(read: SavedQuestionRead, by: "PICK_UP" | "RELOAD" | "NEXT", typed?: string): Promise<"OPENED" | "UNREADABLE" | "HELP"> {
    const checked = SavedQuestionDocSchema.safeParse(read.doc);
    const held = checked.success ? keptOfSaved(read.doc as SavedQuestionDoc) : null;
    if (!checked.success || held === null) return "UNREADABLE";
    const now = Date.now();
    const how = startGoOnOf(held, { pressed: by === "NEXT", readable: read.state === "READY", now });
    // A copy kept before questions had a try gets one now; a reload before its next save finds that one in this tab's entry.
    const entry = by === "RELOAD" ? askHistoryOf(window.history.state) : null;
    const keptTry = held.tried ?? (entry?.step === "read" ? entry.tried : undefined) ?? { id: crypto.randomUUID(), at: 0 };
    if ((how === "AGAIN" || (how === "ASK" && held.choice === undefined)) && held.check.original_question_line !== undefined) {
      // Read in a rewrite that has to be offered again: the person's own words are read as new ones, into this copy.
      copyToReadAnew.current = { id: read.id, revision: read.revision };
      heldTry.current = { words: keptLineOf(held), tried: keptTry };
      return "UNREADABLE";
    }
    const readAt = READING_LEVELS.find((one) => one === checked.data.reading.reading_level) ?? "plain";
    const kept: V4StartKept = how === null ? held : { ...held, goOn: { how, level: readAt } };
    const own = savedQuestionOwnWords(read.doc as SavedQuestionDoc);
    // The check's script may still be on its way (a reload opens a saved question as the page opens): it is waited for.
    const inCrisis = own.length > 0 && ask.offerCrisisHelp([...own]);
    if (inCrisis === true) return "HELP";
    if (inCrisis !== false && (await inCrisis || !alive.current)) return "HELP";
    const words = keptLineOf(kept);
    const goesOnTry: V4StartTry = how === "AGAIN" || how === "ASK" ? { id: keptTry.id, at: now } : keptTry;
    setTried(goesOnTry);
    heldTry.current = null;
    if (by !== "RELOAD") {
      window.history.replaceState(withAskHistory(window.history.state, { step: "ask", words }), "");
      window.history.pushState(withAskHistory(window.history.state, { step: "read", words, savedId: read.id, tried: goesOnTry }), "",
        stepTwoAddress(window.location.search));
    } else {
      window.history.replaceState(withAskHistory(window.history.state, { step: "read", words, savedId: read.id, tried: goesOnTry }), "");
    }
    const signed = checked.data.reading;
    if (by !== "NEXT" || !levelPicked.current) setLevel(readAt);
    setSavedExtras({ ref: signed.check.ref, language: signed.language ?? null, seats: signed.seats ?? null });
    // Typed now in other capitals: what the page holds next is a change to send, as after a reading anew.
    const otherCapitals = typed !== undefined && sameWords(typed) !== sameWords(words);
    takeQuestion({ id: read.id, revision: read.revision,
      page: how === "AGAIN" || otherCapitals ? null : pageHalfText(read.doc) ?? null });
    // Opening never asks for the questions. While no path was asked for, the page listens for them first: the button for the paths would else come without them.
    const questionsFirst = kept.clarify === null && kept.listsAsked === false && read.state === "READY";
    setClarifyGoOn(by === "NEXT" ? "ASK" : questionsFirst || startJoinable(kept, now) ? "JOIN" : null);
    staleOnOpen.current = read.state === "NEEDS_READING" && how === null ? kept.check.ref : null;
    if (!restoreStepTwo(kept)) return "UNREADABLE";
    if (otherCapitals) {
      setQuestion(typed);
      setBox((current) => inTheirCapitals(current, words, typed));
    }
    return "OPENED";
  }

  /**
   * Task 76f (owner card "Where shown"; spec §3.5): Pick up. The step 2 this page holds goes to the account first; then one read of
   * the saved question, and step 2 opens as it was left, with no AI call (the room is read fresh). Gone: the list is read again.
   * Unreadable: step 1 with its title in the box.
   */
  const pickingUp = useRef<string | null>(null);
  async function pickUp(id: string): Promise<void> {
    if (pickingUp.current !== null || pendingRef.current !== null) return;
    pickingUp.current = id;
    try {
      await save.flush();
      let read: SavedQuestionRead;
      try {
        read = await throughSignIn(() => contractClient.readSavedQuestion(id));
      } catch (error) {
        if (savedQuestionGone(error)) {
          lineGoing(id);
          setSavedListReads((count) => count + 1);
        }
        return;
      }
      if (!alive.current) return;
      if (await openSaved(read, "PICK_UP") === "UNREADABLE") {
        const title = savedList?.find((one) => one.id === id)?.question;
        if (title !== undefined) setQuestion(title);
      }
    } finally {
      pickingUp.current = null;
    }
  }

  // Design Document v2 (18b): Pick up pressed on "My questions" arrives as `/debates?pickup=<id>`. The page picks that question up
  // once, as soon as it would offer Pick up itself (signed in, the start step on the site, step 1), and the id leaves the address
  // at the same moment, so a reload does not pick it up again. Gone meanwhile: the list is read again, as for a press here.
  const pickUpNow = useRef(pickUp);
  pickUpNow.current = pickUp;
  const pickedUpFromAddress = useRef(false);
  useEffect(() => {
    if (pickUpId === null || pickedUpFromAddress.current || !listOffered || !onStepOne) return;
    pickedUpFromAddress.current = true;
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${withoutPickUp(window.location.search)}`);
    void pickUpNow.current(pickUpId);
  }, [pickUpId, listOffered, onStepOne]);

  // Task 76f (owner answer S1 A): a reload on step 2 whose entry names a saved question reopens it from the account, as Pick up
  // does, with no AI call; gone or unreadable (or crisis words), step 1 shows the entry's words and the entry is step 1's again
  // (Task 76c's rule).
  const openSavedNow = useRef(openSaved);
  openSavedNow.current = openSaved;
  useEffect(() => {
    if (reopening === null) return undefined;
    const { id, words } = reopening;
    let live = true;
    void (async () => {
      let read: SavedQuestionRead | null = null;
      try {
        read = await contractClient.readSavedQuestion(id);
      } catch {
        read = null;
      }
      if (!live) return;
      setReopening(null);
      const opened = read === null ? null : await openSavedNow.current(read, "RELOAD");
      if (!live || opened === "OPENED") return;
      setQuestion(words);
      window.history.replaceState(withAskHistory(window.history.state, { step: "ask", words }), "",
        stepOneAddress(window.location.pathname, window.location.search));
    })();
    return () => { live = false; };
  }, [reopening]);

  /**
   * Task 76g (read-f1): "Put it back". The answer comes back under its own question's words, as a block of its own after the new
   * questions, and its sentence goes back in the box as it was (answerSentenceOf). It is one more answer: while the most answers an
   * ask carries is reached it waits (the button is muted). When a question on screen already has those very words, the answer goes there instead
   * (one answer per question: as offered when it offers them, else as that question's "Other…" words), in place of its answer.
   */
  function putBack(aside: SetAsideAnswer): void {
    // Review of Task 76g: never past the most answers an ask carries, on any plan (the button is muted then).
    if (goalChoiceCount(goal) >= GOAL_ANSWERS_MAX) return;
    const same = questions.find((one) => one.text === aside.question.text);
    // Intent first (Task 4): with the marks of the question it goes back under (withOutcomeMarks).
    const given: V4GoalAnswer = withOutcomeMarks(same ?? aside.question,
      same === undefined || aside.given.other || same.answers.includes(aside.given.answer) ? aside.given : { ...aside.given, other: true });
    const kept = same === undefined ? [...shown.kept, aside.question] : shown.kept;
    const order = [...shown.questions, ...kept].map((one) => one.text);
    const answers = [...goal.answers.filter((one) => one.question !== given.question), given];
    setGoal({ ...goal, answers: answers.sort((first, second) => order.indexOf(first.question) - order.indexOf(second.question)) });
    setShown({ ...shown, kept, setAside: shown.setAside.filter((one) => one !== aside) });
    setHeld((current) => new Map(current).set(given.question, { answer: given.answer, other: given.other, text: answerSentenceOf(aside.question, aside.given) }));
  }

  // Task 76 (read-d3, choose-d2): "Make this my question" puts the card's question in place of the words in the box (the
  // sentences stay); Undo puts the words back. The words before the first swap are kept until then.
  const swapWords = useRef<string | null>(null);
  function makeMyQuestion(cardId: string): void {
    const card = plan?.cards.find((one) => one.card_id === cardId);
    if (card === undefined || card.as_question === null) return;
    if (swapWords.current === null) swapWords.current = ownWords(boxWords);
    const words = card.as_question;
    setBox((current) => boxOwnWords(current, words));
  }
  const swap = plan?.questionSwap ?? null;
  useEffect(() => {
    if (swap === null) {
      const before = swapWords.current;
      if (before === null) return;
      swapWords.current = null;
      setBox((current) => boxOwnWords(current, before));
      return;
    }
    setBox((current) => ownWords(boxLine(current)) === swap.question.trim() ? current : boxOwnWords(current, swap.question));
  }, [swap]);

  // Task 76 (choose-f4, choose-f5): "Your paths are ready ↓" while the list landed out of sight (no IntersectionObserver, as in
  // jsdom: out of sight); the note brings row 1 into view and gives it focus, and the answered questions fold (read-d4 A).
  // Whether row 1 is in sight: null until the observer has said so for this landing. The note waits for its word (it used to
  // show for a frame above the bar, and go, whenever the list landed in sight).
  const [firstRowSeen, setFirstRowSeen] = useState<boolean | null>(null);
  useEffect(() => {
    if (!start.justLanded) return undefined;
    const row = stepTwo.current?.querySelector("[data-pick-row]") ?? null;
    if (row === null || typeof IntersectionObserver !== "function") {
      setFirstRowSeen(false);
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => setFirstRowSeen(entries.some((entry) => entry.isIntersecting)));
    observer.observe(row);
    return () => {
      observer.disconnect();
      setFirstRowSeen(null);
    };
  }, [start.justLanded]);
  function goToFirstPath(): void {
    setAnswersFolded(true);
    const row = stepTwo.current?.querySelector<HTMLElement>("[data-pick-box]") ?? null;
    row?.closest("[data-pick-row]")?.scrollIntoView?.({ block: "center" });
    row?.focus({ preventScroll: true });
  }

  // Task 76c (read-f2, choose-f2; answer Q2 A): what leaving would lose. On step 2's side: an answer picked, words typed in its
  // box beyond the answers' sentences, or paths the person shaped (Task 71's `shaped`); never the question alone, and never a
  // list nobody touched (the server reads the same words again for free for 10 minutes, a reload included).
  function stepTwoAtRisk(): boolean {
    if (readLine === null) return false;
    const sentencesOut = box.placed.reduce((emptied, placed) => boxRemove(emptied, placed.key), box);
    return goal.answers.length > 0 || boxChanged(sentencesOut, rewriteLine ?? readLine) || start.shaped;
  }
  /** Step 1's typed words (journey-d4 A): not words the page filled in itself, nor the words this tab's entry holds (ask-f12). */
  function stepOneAtRisk(): boolean {
    if (step !== "ask" || trimmed.length === 0) return false;
    const held = askHistoryOf(window.history.state);
    const kept = held === null || held.step === "started" ? null : held.words;
    return trimmed !== filledByItself.trim() && trimmed !== initialQuestion.trim() && kept?.trim() !== trimmed && kept !== plain;
  }
  /**
   * Task 76f (owner answer S2 A): while the account keeps the question, step 2 risks only a change not saved yet (on its way, or
   * not landed); while saving is off or stopped (20 kept included), Task 76c's rule.
   */
  function stepTwoLeaveRisk(): boolean {
    return accountKeeps ? changeUnsaved : stepTwoAtRisk();
  }
  useLeaveSiteGuard(() => stepOneAtRisk() || stepTwoLeaveRisk(), leaving);
  // An automatic load of a new version of the site waits while the AIs read the question or a press is on its way. On step 2 the words
  // the account already holds do not hold it: the latest change is saved first, and the page opens step 2 again as it was. Words typed
  // there and not yet part of the question (a path not added, a rewrite not saved) hold it as anywhere.
  // A list being written again, a "Just answer it" that waits for the questions or the paths, linked paths an AI is writing one text
  // for, and a path being linked, are known to this page alone.
  useHoldNewVersion(busy || nextPress !== "IDLE" || reopening !== null || start.writingAgain || justAfterLists !== null || linking !== null
    || start.plan?.paths.some((path) => path.wording === "WRITING") === true
    || (step === "read" && ["CHECKING", "LANGUAGE_CHOICE", "READING", "MERGING"].includes(start.phase)));
  useWordsKeptForNewVersion(step === "read" && accountKeeps, () => textsOf(save.keptText()), async () => await save.flush() === "SAVED");

  /**
   * Task 76c: puts step 2's entry (back) on top of this tab's history; the address says only that it is step 2. Task 76f: with the
   * question the account keeps (a reload then reopens it from the account).
   */
  function pushStepTwo(words: string): void {
    const kept = savedIdRef.current;
    window.history.pushState(withAskHistory(window.history.state, { step: "read", words, ...(kept === null ? {} : { savedId: kept }), ...triedEntry() }), "",
      stepTwoAddress(window.location.search));
  }

  /** Task 76c: the ⋯ menu, Options sheet, More drawer or a phone's drawer open on step 2 (the innermost, when one is inside another); null: none. */
  function openOverlay(): HTMLElement | null {
    return [...(stepTwo.current?.querySelectorAll<HTMLElement>(".a4StartMenu, .a4StartSheet, .a4StartMore, .ap-phoneMore") ?? [])].at(-1) ?? null;
  }

  /**
   * Task 76c: the browser's Back or Forward moved this tab to another entry. (1) A press waiting out its Undo window:
   * Back is its Undo, so nothing is ever sent, and step 2's entry goes back on top (step 1's "Just answer it" has no step-2
   * entry behind it: Back leaves the page as usual and nothing is sent); from the send until the outcome Back is held: step 2's
   * entry goes back and nothing else changes. (2) On step 2 with a ⋯ menu, the Options sheet, the More drawer or a phone's drawer open, only that
   * closes; while a path is being linked, only the linking ends; and step 2's entry goes back. (3) Otherwise the page shows what the entry holds: step 1 (its words are the page's
   * own); step 2 as held when the page holds it for those words, else step 1 with them, as a reload would; or a started
   * question's line. Another page's entry is the browser's to show.
   */
  function historyMoved(state: unknown): void {
    const arrived = askHistoryOf(state);
    const waiting = pendingRef.current;
    if (waiting !== null) {
      if (!pendingSent.current) undoPending();
      if (waiting.press !== "quick" && readLine !== null) pushStepTwo(readLine);
      return;
    }
    if (step === "read" && arrived?.step !== "read") {
      if (linking !== null) {
        setLinkingPath(null);
        if (readLine !== null) pushStepTwo(readLine);
        return;
      }
      const open = openOverlay();
      if (open !== null) {
        open.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        if (readLine !== null) pushStepTwo(readLine);
        return;
      }
    }
    if (arrived === null) {
      // The tab no longer has this place's words, as after a sign-out elsewhere: the page has what stands on it, and goes to that step with it.
      if (namesAskWords(state)) setStep(readLine !== null && askStepOf(state) === "read" ? "read" : "ask");
      return;
    }
    if (arrived.step === "started") {
      setStartedRun(arrived.runId);
      setStep("ask");
      setQuestion("");
      return;
    }
    setStartedRun(null);
    if (arrived.step === "read" && arrived.words === readLine) {
      setStep("read");
      return;
    }
    setStep("ask");
    if (arrived.step === "read") {
      setQuestion(arrived.words);
      if (arrived.tried !== undefined) heldTry.current = { words: arrived.words, tried: arrived.tried };
      window.history.replaceState(withAskHistory(state, { step: "ask", words: arrived.words, ...(arrived.tried === undefined ? {} : { tried: arrived.tried }) }), "",
        stepOneAddress(window.location.pathname, window.location.search));
    }
  }
  const historyMovedNow = useRef(historyMoved);
  historyMovedNow.current = historyMoved;
  useEffect(() => {
    const onMove = (event: PopStateEvent): void => historyMovedNow.current(event.state);
    window.addEventListener("popstate", onMove);
    return () => window.removeEventListener("popstate", onMove);
  }, []);

  /**
   * Task 76c (read-f2, choose-f2): the logo (home) and the bar's Ask button (this very page) leave what is here. While
   * something would be lost it asks first, in the page ("Leave this page? The paths the AIs suggested will be lost."); never
   * for the question alone. Stay keeps the page; Leave loads the link's page afresh, without the browser asking again. A
   * click that opens another tab loses nothing.
   */
  function onBrandClick(event: MouseEvent<HTMLAnchorElement>): void {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!stepTwoLeaveRisk()) return;
    event.preventDefault();
    brandLink.current = event.currentTarget;
    // Task 76f (owner answer S2 A): while the account keeps the question, the question names the change not saved yet.
    leaveKey.current = accountKeeps ? "v4.ask.leaveUnsaved" : "v4.ask.leavePaths";
    setLeaveAsking(true);
  }
  function stayHere(): void {
    setLeaveAsking(false);
    brandLink.current?.focus();
  }
  function leaveHere(): void {
    const link = brandLink.current;
    setLeaveAsking(false);
    if (link === null) return;
    leaving.current = true;
    // The page loads afresh: the top bar's sign shows until it does.
    markNavigationPending();
    loadPage(link.href);
  }
  // Task 76c (read-f2): back on step 1 with the words read, one line under Next says what waits for them. Intent first (Task 7):
  // the question checked with no list asked yet; Next, then "Show me the paths" asks for them (the earlier "paths are kept" line is retired).
  const pathsKeptLine = step === "ask" && readLine !== null && plain === readLine && start.phase === "CHECKED"
    ? <p className="sm t2 a4AskPathsKept" role="status">{t(catalog, "v4.ask.pathsKeptShow")}</p>
    : null;

  // ask-d1 / ask-d6 A: the header knows the session from this page, so a signed-out visitor reads "Sign in" at its end (the
  // way back is this page) and a signed-in person the round account button. ask-f6 / journey-f19: no classic link here.
  // V4 start step, Task 75c (owner answer Q15, 5 Nov): the level is chosen only here, for this question (the step-1 level block);
  // the header offers no level change. Task 75d: and shows no level (no menu or label in any header, the owner's 5 Nov answers);
  // Task 76j: so no level is handed to it at all. Task 76c: the logo asks first while something would be lost.
  const header = <V4Header catalog={catalog} session={session} onBrandClick={onBrandClick} />;
  // read-f17: one line, never both: while the room notice says one question already waits, its refusal adds nothing.
  const refusalAlert = refusal === null || (refusalWaits && waitingShown) ? null : <p className="err a4AskRefusal" role="alert"><I.warn /><span>{refusal}</span></p>;
  // Only one company's AIs can be reached: the notice, above the buttons of the step whose press the server held.
  const oneCompanyNotice = oneCompany === null ? null : (
    // Whenever the reading step ran for this question (a list or none, or left early, and whichever button was pressed after it), the reading
    // was counted, so the notice says nothing about the quota. An ask with no reading keeps the body that names it.
    <V4OneCompanyNotice kind="ask" busy={oneCompanyBusy}
      afterReading={oneCompany.handOver?.readingRan === true}
      onStart={() => void sendHeldAsk(false)} onWait={() => void sendHeldAsk(true)} catalog={catalog} />
  );
  const oneCompanyAtStepOne = oneCompany?.sending.press === "quick" ? oneCompanyNotice : null;
  const oneCompanyAtStepTwo = oneCompany !== null && oneCompany.sending.press !== "quick" ? oneCompanyNotice : null;
  // Task 76, step 2's lines. Above the bar (read-f9): the reset line (unless the card already says it) or the room notice, and
  // a refusal at Start, one line each: not while sentence D says it (read-f17), not while the card says a stale reading or the
  // site's new widest (answer Q8), whose way forward the bar says: how many to untick or link.
  const cardSaysQuota = startRoom !== null && start.phase === "NONE" && start.noneLine === "QUOTA";
  const stepTwoRefusal = refusal === null || (refusalWaits && waitingShown) || (refusalStart === "STALE" && startRoom !== null)
    || (refusalStart === "NARROWED" && start.narrowedTo !== null) ? null : <p className="err a4AskRefusal" role="alert"><I.warn /><span>{refusal}</span></p>;
  // Task 76b: a press's own lines, one at a time: the plan still unknown after its read at the press (read-f3; step 1: under
  // the buttons), a declined consent at Start (ask-f8: Task 70b's line, "Show it again" pressing the same button again), and
  // after Undo the shared note's confirmation (answer Q13), which goes after a few seconds.
  const planUnknownLine = planUnknown
    ? <p className="err a4AskRefusal a4AskPlanUnknown" role="alert"><I.warn /><span>{t(catalog, "v4.ask.planUnknown")}</span></p>
    : changedAtCheck === step
      ? <p ref={changedLine} className="err a4AskRefusal a4AskChanged" role="alert" tabIndex={-1}><I.warn /><span>{t(catalog, "v4.ask.changedWhileChecking")}</span></p>
      : null;
  const declinedAtStartLine = declinedAtStart === null ? null : (
    <p className="sm t2 a4AskDeclined" role="status">
      {t(catalog, "v4.ask.consentDeclined")}{" "}
      <button type="button" className="link ak-linkBtn" onClick={() => void pressStart(declinedAtStart)}>{t(catalog, "v4.ask.consentShowAgain")}</button>
    </p>
  );
  const undoneNote = undone ? (
    <V4UndoNote
      state="cancelled"
      label=""
      sendsAt={0}
      durationMs={START_UNDO_MS}
      onUndo={() => undefined}
      undoLabel={t(catalog, "v4.start.undo")}
      stillLine={t(catalog, "v4.undo.still")}
      announce={t(catalog, "v4.start.undo.announce")}
      sendingLine={t(catalog, "v4.ask.starting")}
      confirmedLine={t(catalog, "v4.start.undo.done")}
      takeFocus={false}
    />
  ) : null;
  // Each Delete waiting out its Undo window, in the shared Undo note ("Deleted “…”", Undo, the shrinking
  // line); it goes once the DELETE is sent.
  const deleteNotes = <V4SavedDeleteNotes waiting={waitingDeletes} catalog={catalog} onUndo={undoDelete} onHold={holdDelete} />;
  // Task 76f (spec §3.3, §3.4): why the account stopped keeping this question, above the bar: changed in another window, 20 already
  // kept, or signed out (the existing line, unless the card already says it); any other refusal stops saving quietly.
  const savedStopKey = save.stopped === "ELSEWHERE" ? "v4.saved.elsewhere" : save.stopped === "FULL" ? "v4.saved.full"
    : save.stopped === "SIGNED_OUT" && start.noneLine !== "SIGNED_OUT" ? "v4.start.none.SIGNED_OUT" : null;
  const savedStopLine = savedStopKey === null ? null : <p className="sm t2 a4AskSavedStopped" role="status">{t(catalog, savedStopKey)}</p>;
  const stepTwoAbove = (
    <>
      {stepTwoWait === null ? (
        <div id={`${ids}-room2`}>
          <RoomNotice room={ask.room} catalog={{ ...newDebateCatalog, ...billingCatalog }} locale={locale} />
        </div>
      ) : cardSaysQuota ? null : <V4MoneyLines lines={[stepTwoWait]} catalog={catalog} />}
      {declinedAtStartLine}
      {planUnknownLine}
      {stepTwoRefusal}
      {oneCompanyAtStepTwo}
      {savedStopLine}
      {undoneNote}
    </>
  );

  // The map during the Undo window, before any run exists: the question as it is
  // sent and the paths being sent, each being looked into (Start: the plan as it stands, so a combine written meanwhile shows;
  // "Just answer it" at READY: the menu's top paths; otherwise none, and the AIs are choosing). Task 61's tree, read-only (no
  // pick boxes), the question's card selected, no panel and nothing pulsing; the shared note under the question. Task 76i: the
  // drawing is V4PendingMap, which the map page also draws until its first run read (the hand-off below).
  const pendingPaths = useMemo(() => pending === null ? null
    : pendingPathsOf(pending.press === "start" && pending.handsOver ? plan : pending.topPaths), [pending, plan]);
  const pendingMap = useMemo(() => pending === null || pendingPaths === null ? null
    : buildV4PendingMap({ questionLine: pending.line, paths: pendingPaths }), [pending, pendingPaths]);
  /** Task 76i (wait-f14): the paths the map shows now (a combine written during the send included), for the hand-off at STARTED. */
  const shownPendingPaths = useRef(pendingPaths);
  shownPendingPaths.current = pendingPaths;
  const pendingWords = pending === null ? "" : pending.share === null ? t(catalog, "v4.start.undo.noteNoShare")
    // the design writes no middle dot in visible words: "Starting your question, about 18% of today"
    : unDot(t(catalog, "v4.start.undo.note", { share: t(catalog, pending.share.key, pending.share.values) }));
  // 12-map.js MapRunning (as the map page's own hand-off draws it): the stage, the page column, the four steps with the map's
  // marked and the question large, then the map while the AIs look into it.
  const pendingView = pending === null || pendingMap === null ? null : (
    <div className="mp-stage a4AskPendingStage">
    <div ref={pendingBox} className="mp-main m4DebMain a4AskPendingMap" id="page-content" tabIndex={-1}>
      <div className="stack g16">
        <V4Steps current="map" shape="line" catalog={catalog} />
        <p className="q big mp-runQ" dir="auto">{ownWords(pending.line)}</p>
      </div>
      <V4PendingMap
        map={pendingMap}
        catalog={catalog}
        locale={locale}
        rootExtra={(
          <>
            {pendingMap.pending ? <p className="sm mut a4RunChoosing" role="status">{t(catalog, "v4.paths.choosing")}</p> : null}
            <V4UndoNote
              state={pendingPhase === "COUNTING" ? "counting" : "sending"}
              label={pendingWords}
              sendsAt={pending.sendsAt}
              durationMs={START_UNDO_MS}
              onUndo={undoPending}
              undoLabel={t(catalog, "v4.start.undo")}
              stillLine={t(catalog, "v4.undo.still")}
              announce={t(catalog, "v4.start.undo.announce")}
              sendingLine={t(catalog, pendingPhase === "WRITING" ? "v4.start.ticked.writesFirst" : "v4.ask.starting")}
              confirmedLine={t(catalog, "v4.start.undo.done")}
              returnFocus={() => pendingBox.current?.querySelector<HTMLElement>(".m4MapRoot") ?? null}
            />
          </>
        )}
      />
    </div>
    </div>
  );
  // Design Document v2 (16b): a stretch of the sentence leads to its question: the group comes into view and the focus goes to
  // the answer the sentence showed (the chosen one, or the assumed one), else to the group's first button. The page moves
  // there itself: following the link would add an entry to the tab's history, which holds the steps (Task 76c). Answered
  // questions folded away (read-d4 A) open first.
  const groupToShow = useRef<string | null>(null);
  function showGroup(id: string): void {
    const group = document.getElementById(id);
    if (group === null) return;
    if (typeof group.scrollIntoView === "function") group.scrollIntoView({ block: "center", behavior: lessMotion() ? "auto" : "smooth" });
    const answer = group.querySelector<HTMLElement>('button[aria-pressed="true"]') ?? group.querySelector<HTMLElement>(".a4ChipAssumed")
      ?? group.querySelector<HTMLElement>("button");
    answer?.focus({ preventScroll: true });
  }
  function goToGroup(event: MouseEvent<HTMLAnchorElement>, id: string): void {
    event.preventDefault();
    if (answersFolded) {
      groupToShow.current = id;
      setAnswersFolded(false);
      return;
    }
    showGroup(id);
  }
  useEffect(() => {
    const id = groupToShow.current;
    if (id === null || answersFolded) return;
    groupToShow.current = null;
    showGroup(id);
  }, [answersFolded]);
  // Task 76h (read-f5, r2-6): the questions' one status line says "No extra questions for this one." when none come; never for
  // crisis words (a later flip of the patterns), whose line then says nothing.
  const clarifyShown = !clarify.waiting && questions.length === 0 && ask.flagsCrisis(clarifyLine ?? "") ? { ...clarify, reply: null } : clarify;
  const stepTwoWhy = [!boxLongEnough && !boxCrisis ? `${ids}-short2` : null, tooLong ? `${ids}-long2` : null]
    .filter((id): id is string => id !== null).join(" ") || undefined;

  // One tree for both steps, so the consent / crisis / language pop-ups stay mounted in one place. During Start's
  // Undo window the map stands in the step's place; the step's state stays in memory, so Undo brings it back as it was.
  // The redesign (build/app/screens/10-ask.js): step 1 is a stage with the landing page's threads behind it, meeting at the
  // question box; the form on the left, on the right "My questions" and "Not started yet" (or, on a first visit, the seed of
  // the map). Step 2 is the step's head, then the two panels side by side in a tray, then the start bar.
  // The Beta note: on step 1, under the question box, as the design places it (10-ask.js Ask). A first visit draws none
  // (10-ask.js AskFirstVisit: the promise line and the Free notice only), so it shows once the account says it is a return.
  const betaNote = <div data-quiet="1" {...(betaHeld ? HELD : {})}><BetaNote className="a4BetaNote" /></div>;
  return (
    <>
      {header}
      {pendingView !== null ? pendingView : stepOneShown ? (
        <ThreadsHost className="ak-stage" density={0.42}>
          <div ref={stepOne} className="ak-in a4AskMain" id="page-content" tabIndex={-1}>
            <div className="ak-form">
              {/* Task 76c (choose-f21, answer Q3): the page opened on a started question's entry: one line at the top, with its map. */}
              {startedRun === null ? null : (
                <p className="sm t2 a4AskStarted" role="status">
                  {t(catalog, "v4.ask.started")}{" "}
                  <Link className="link" href={`/debates/${encodeURIComponent(startedRun)}`}>{t(catalog, "v4.ask.openItsMap")}</Link>
                </p>
              )}
              {/* journey-f18 / read-f25: the four steps, this one marked. */}
              <V4Steps current="question" shape="line" catalog={catalog} />
              <h1 id={`${ids}-title`} className="h-big ak-title a4AskTitle" data-quiet="1">
                <label htmlFor={`${ids}-q`}>{t(catalog, "v4.ask.title")}</label>
              </h1>
              {usedUp === null ? null : (
                <p id={`${ids}-usedup`} className="note tell a4AskUsedUp" role="status"><I.clock /><span className="t2">{t(catalog, usedUp.key, usedUp.values)}</span></p>
              )}
              {/* The question box is what this screen is about: the crest and the two lights; the threads meet at it. */}
              <div ref={stepOneQuestion} className="ak-box crest lit a4AskQuestion" data-flow-focus="1">
                <textarea
                  ref={questionField}
                  id={`${ids}-q`}
                  className="ak-ta q a4AskField a4AskFieldGrow"
                  rows={firstRows}
                  dir="auto"
                  value={question}
                  onChange={(event) => {
                    setQuestion(event.target.value);
                    // ask-f14: the red "nothing was started" line was about the words before; new words clear it.
                    if (refusal !== null) setRefusal(null);
                  }}
                  onKeyDown={pressOnEnter}
                  onFocus={() => setBoxFocused(true)}
                  onBlur={() => setBoxFocused(false)}
                  placeholder={t(catalog, "v4.ask.questionPlaceholder")}
                  aria-labelledby={`${ids}-title`}
                  aria-describedby={stepOneWhy}
                />
                {/* ask-f14: the one grey reason line that says why Next cannot be pressed yet, in the box's foot. */}
                <div className="ak-boxFoot">
                  <span id={reasonKey === null ? undefined : `${ids}-why`} className="sm mut a4AskWhy">{reasonKey === null ? null : t(catalog, reasonKey)}</span>
                </div>
              </div>
              {/* ask-d1: the one grey promise line, for first visits only (its place held until known); then the Free notice. */}
              {promise === "NONE" ? null : (
                <p
                  className="t2 a4AskPromise"
                  data-quiet="1"
                  {...(promise === "HOLD" ? HELD : {})}
                >
                  {t(catalog, "v4.ask.promise")}
                </p>
              )}
              {stepOneNotice}
              {promise === "NONE" ? betaNote : null}

              {/* Task 75d (owner, 5 Nov, second round): the level choice is on every first screen, starting on Plain words. */}
              <div data-quiet="1">
                <fieldset className="ak-level a4AskLevels">
                  <legend className="label a4AskLegend">{t(catalog, "v4.ask.levelLegend")}</legend>
                  {/* ask-f15: one choice of three, native radios (arrow keys move and choose, in either writing direction), drawn as
                      the design's tabs. */}
                  {/* Owner, 6 Dec 2026: one pill glides to the level picked, and Expert is gold with the pricing Max glint. */}
                  <V4LevelTabs
                    options={READING_LEVELS}
                    value={level}
                    name={`${ids}-level`}
                    gold="expert"
                    labelOf={(option) => t(catalog, `v4.readingLevel.${option}`)}
                    onPick={pickLevel}
                  />
                  {/* Task 75b (ask-d2): one changing sentence; since 28 Dec 2026 (owner) on a plate, its words settling in as it changes. */}
                  <V4LevelText options={READING_LEVELS} value={level} textOf={(option) => t(catalog, SHOWS_KEYS[option])} />
                  {/* Task 75b (owner answer Q15, 5 Nov): the level belongs to this question; "What does it change?" opens the honest
                      note in place, and closes it again. */}
                  <p className="sm t2 a4AskLevelKept">
                    {t(catalog, "v4.ask.levelKept")}{" "}
                    <button
                      type="button"
                      className="link ak-linkBtn a4AskLevelWhat"
                      aria-expanded={levelWhatOpen}
                      aria-controls={`${ids}-honest`}
                      onClick={() => setLevelWhatOpen((open) => !open)}
                    >
                      {t(catalog, "v4.ask.levelWhat")}
                    </button>
                  </p>
                  {levelWhatOpen ? <p id={`${ids}-honest`} className="sm mut">{t(catalog, "v4.ask.levelHonest")}</p> : null}
                </fieldset>
                {stepOneImpact}
              </div>

              {/* Task 75b (ask-d2 A, journey-d3 A): step 1's buttons, one row under the level choice at every width (the design's
                  phone keeps the row in the page). ask-d1 A: signed out, both go to sign in, with the way back to this page. */}
              <V4StartBar
                job="NEXT"
                catalog={catalog}
                locale={locale}
                freePlan={ask.planIsFree}
                narrow={narrow}
                textFocused={boxFocused}
                helpFirst={!signedOut && helpFirst}
                publicNotice={null}
                next={signedOut
                  ? { label: t(catalog, "v4.ask.continue"), disabled: false, busy: false, describedBy: `${ids}-signin`, href: signInHref,
                    linkRef: signInNext, onPress: (event) => { if (event !== undefined) helpBeforeSignIn(event as MouseEvent<HTMLAnchorElement>); } }
                  // Task 70b: busy and still "Next" while the consent window is open, "Reading…" once it is given.
                  : { label: nextPress === "READING" ? t(catalog, "v4.ask.reading")
                    : gettingReady ? t(catalog, "v4.ask.gettingReady") : t(catalog, "v4.ask.continue"),
                  disabled: nextGreyed, busy: nextPress !== "IDLE", ...(stepOneWhy === undefined ? {} : { describedBy: stepOneWhy }),
                  onPress: () => void goOn() }}
                justAnswer={signedOut
                  ? { shown: true, ready: true, describedBy: `${ids}-signin`, href: signInHref,
                    onPress: (event) => { if (event !== undefined) helpBeforeSignIn(event as MouseEvent<HTMLAnchorElement>); } }
                  // Task 76b (read-f3): "Checking your plan…" while its press reads a plan still unknown.
                  : { shown: true, ready: !justGreyed, busy: checkingPlan === "quick", ...(stepOneWhy === undefined ? {} : { describedBy: stepOneWhy }),
                    label: checkingPlan === "quick" ? t(catalog, "v4.ask.checkingPlan")
                      : gettingReady ? t(catalog, "v4.ask.gettingReady") : t(catalog, "v4.ask.justAnswer"),
                    onPress: () => void justAnswer() }}
                // ask-f8: after a declined consent, right under Next; "Show it again" is a fresh press of Next.
                // Task 76c (read-f2): after Back, "Your paths are kept. Press Next to see them." right under Next too.
                declined={<>
                  {!signedOut && declinedAtNext ? (
                    <p className="sm t2 a4AskDeclined a4AskUnderNext" role="status">
                      {t(catalog, "v4.ask.consentDeclined")}{" "}
                      <button type="button" className="link ak-linkBtn" onClick={() => void goOn()}>{t(catalog, "v4.ask.consentShowAgain")}</button>
                    </p>
                  ) : null}
                  {pathsKeptLine}
                </>}
                // r2-4: the grey quota line under Next, on every visit; signed out, the sign-in line. Task 76b (read-f3): a plan
                // still unknown after the press's read says so here, under the buttons.
                under={signedOut || expects === "OUT"
                  ? <p id={`${ids}-signin`} className="sm mut a4AskSignInFirst">{t(catalog, "v4.ask.signInFirst")}</p>
                  : <>{planUnknownLine}<p className="sm mut a4AskQuotaNote a4AskUnderNext">{t(catalog, "v4.ask.readingUsesQuota")}</p></>}
                above={<div className="ak-lines">{stepOneRoomLines}{refusalAlert}{oneCompanyAtStepOne}{undoneNote}</div>}
              />
            </div>

            {/* The side: "My questions" (the shelf), then "Not started yet" with any Delete's shared Undo note; on a first visit the
                seed of the map instead. Task 75d: no level rides the shelf's links. */}
            <aside className="ak-side">
              <V4MapShelf load={shelf.load} catalog={catalog} locale={locale} />
              {/* "Not started yet" stands under the shelf, so it waits for the shelf's read: drawn before it, it was pushed down
                  (on a computer out of the window) a moment later, when "My questions" arrived above it. */}
              {listOffered && shelf.load.status !== "LOADING" ? (
                <V4NotStarted items={notStartedItems} locale={locale} catalog={catalog} onPickUp={(id) => void pickUp(id)} onDelete={deleteSaved} />
              ) : null}
              {deleteNotes}
              {firstVisitShown ? <V4MapSeed question={question} catalog={catalog} /> : null}
            </aside>
          </div>
        </ThreadsHost>
      ) : (
        <div
          ref={stepTwo}
          id="page-content" tabIndex={-1}
          className="ap-wrap a4AskMainRead"
          // read-f9: while text entry on step 2 has focus, the bar steps back into the page (buttons and check boxes never count).
          onFocus={(event) => setTextFocused(typesWords(event.target))}
          onBlur={() => setTextFocused(false)}
        >
          {/* The step's head (10-ask.js head2): the four steps, then the person's question under a small label, with "Edit my
              question" beside it, the way back to step 1 (it does what Back does). The heading follows the box's words. */}
          <div className="stack g32">
            <V4Steps current="look" shape="line" catalog={catalog} />
            <div className="stack g8 a4ReadAsked">
              <p className="row g16 sm a4ReadAskedHead">
                <span className="mut a4ReadAskedLabel">{t(catalog, "v4.read.questionLabel")}</span>
                <button type="button" className="link ak-linkBtn a4ReadEdit a4AskBack" onClick={toStepOne}>{t(catalog, "v4.read.editMyQuestion")}</button>
              </p>
              {/* The question as the page's title keeps to three lines and opens where it stands (V4TitleHead). */}
              <V4TitleHead text={askedWords} opens={{ all: t(catalog, "v4.paths.lineAll"), less: t(catalog, "v4.paths.lineLess") }}
                heading={{ ref: readHeading, tabIndex: -1, className: "h-page a4ReadAskedTitle", style: { maxWidth: "26ch" }, dir: "auto" }} />
            </div>
          </div>
          <div className="tray ap-grid">
            <section className="panel stack g24 a4AskCard" aria-labelledby={`${ids}-read`}>
              {/* "How we read your question": a blue tile (we tell you), the title, and the hint (or, while the AIs read, the
                  state line that says so). */}
              <div className="ap-head a4ReadHead">
                <Tile icon="eye" kind="tell" />
                <div>
                  <h2 id={`${ids}-read`} className="h-sec a4AskReadTitle">{t(catalog, "v4.read.title")}</h2>
                  {readWaits ? <State kind="run" aria-hidden="true">{t(catalog, "v4.read.clarifyWaiting")}</State>
                    : boxStands ? null : <p className="sm mut a4ReadHint">{t(catalog, "v4.read.assumptionsHint")}</p>}
                </div>
              </div>

              {readWaits ? (
                // While the AIs read the question: the sentence's place, held (a picture, so hidden from screen readers).
                <div className="say tell stack g12" aria-hidden="true">
                  <div className="sk" style={{ height: 14, width: "92%" }} />
                  <div className="sk" style={{ height: 14, width: "84%" }} />
                  <div className="sk" style={{ height: 14, width: "58%" }} />
                </div>
              ) : boxStands ? (
                <div className="field ap-box a4AskBlock">
                  <label id={`${ids}-q2label`} className="label a4AskLabel" htmlFor={`${ids}-q2`}>
                    {t(catalog, "v4.read.questionLabel")}
                  </label>
                  {/* Task 70b (read-d2): the box starts as the line read at Next; what is typed here joins it and is never read again.
                      Task 76 (read-d3): the answers' sentences live here too; the box shows its text exactly as typed, and Start sends
                      it tidied (boxLine). Typing over a sentence unticks its answer. */}
                  <textarea
                    ref={boxField}
                    id={`${ids}-q2`}
                    className={boxFlash ? "textarea a4AskField a4AskFieldSmall v4Highlight" : "textarea a4AskField a4AskFieldSmall"}
                    rows={2}
                    dir="auto"
                    value={box.text}
                    onChange={(event) => {
                      const next = boxTyped(box, event.target.value);
                      const dropped = boxDropped(box, next);
                      setBox(next);
                      if (dropped.length > 0) {
                        setGoal((current) => ({ ...current, answers: current.answers.filter((given) => !dropped.includes(given.question)) }));
                        // Task 76g: a held sentence typed over is the person's now; ticking the answer again gives its own sentence.
                        setHeld((current) => withoutHeld(current, dropped));
                      }
                    }}
                    aria-labelledby={`${ids}-q2label`}
                    aria-describedby={stepTwoWhy}
                  />
                  {!boxLongEnough && !boxCrisis ? (
                    <p id={`${ids}-short2`} className="help">{t(catalog, "v4.ask.tooShort")}</p>
                  ) : null}
                  {tooLong ? <p id={`${ids}-long2`} className="err a4AskRefusal" role="alert"><I.warn /><span>{t(catalog, "v4.read.tooLong")}</span></p> : null}
                  {/* ask-f13: while a rewrite of Next is in force, the person's own words are one small link away. */}
                  {rewriteLine === null ? null : (
                    <p className="sm a4AskUseMine">
                      <button type="button" className="link ak-linkBtn" onClick={keepOwnWords}>{t(catalog, "v4.ask.useMyWords")}</button>
                    </p>
                  )}
                </div>
              ) : null}
              {/* Design Document v2 (16b): the sentence, then what its two lines mean and "Use my words instead"; under the box the
                  person chose, the way back to the sentence. One button, so the focus stays on it across the change. A box that
                  came by itself (it has something to say) has no way back until that is settled. */}
              {readWaits || (boxStands && (!restated || boxSays)) ? null : (
                <div className="stack g12">
                  {boxStands ? null : <V4ReadSentence parts={readSentence} groupIdOf={readGroupId} onGoTo={goToGroup} catalog={catalog} />}
                  <div className="row g16 sm a4ReadLegend">
                    {boxStands ? null : <span key="assumed" className="a4ReadKey"><span className="ap-as">{t(catalog, "v4.read.ourAssumption")}</span></span>}
                    {boxStands ? null : <span key="chosen" className="a4ReadKey"><span className="ap-ch">{t(catalog, "v4.read.yourChoice")}</span></span>}
                    <button
                      key="swap"
                      type="button"
                      className="btn quiet sm a4ReadSwap"
                      onClick={() => {
                        focusOwnBox.current = !ownBox;
                        setOwnBox(!ownBox);
                      }}
                    >
                      {t(catalog, ownBox ? "v4.read.showReading" : "v4.read.useOwnWords")}
                    </button>
                  </div>
                </div>
              )}

              {/* Task 76h (read-f5, read-f8, read-f15, read-f23, ask-d3): the questions' one status line, the wait and its held rows,
                  the questions (the answered ones fold once a path is used, read-d4 A) and Free's joined line. Task 76g (read-f1): the
                  answers a new reading kept are blocks after its questions; the ones it set aside are lines where their question was. */}
              <V4AskQuestions
                clarify={clarifyShown}
                questions={questions}
                goal={goal}
                planIsFree={freePlan}
                seeded={clarifySeed !== undefined}
                onAnswer={answerQuestion}
                fold={{ folded: answersFolded, onShow: () => setAnswersFolded(false) }}
                setAside={shown.setAside}
                onPutBack={putBack}
                quiet={shown.quiet}
                waitInHead={readWaits}
                {...(readAssumptions === undefined ? {} : { assumptions: readAssumptions })}
                catalog={catalog}
                newDebateCatalog={newDebateCatalog}
                locale={locale}
              />
              {/* Intent first (plan 2026-12-21, Task 7; spec §5 step 2): no path is written yet. At the bottom of the questions, once
                  the check passed and they are on screen (or the page waited long enough for them: mayGoOn), "Show me the paths" asks for them from the question and the answers; again
                  after a lists call that broke or whose check could not run (final review A5: useStartPaths' startListsAskAgain). */}
              {(start.phase === "CHECKED" || startListsAskAgain(start.phase, start.noneReason, start.listsFor !== null))
                && clarify.mayGoOn ? (
                <p className="a4ReadShowPaths">
                  <button type="button" className="btn out a4ReadShowPathsBtn" disabled={!showPathsReady} onClick={() => void showPaths()}
                    {...(showPathsReady || stepTwoWhy === undefined ? {} : { "aria-describedby": stepTwoWhy })}>
                    {t(catalog, "v4.read.showPaths")}
                  </button>
                </p>
              ) : null}
            </section>

            {/* Spec §2 item 2: "What we'll look into", beside the reading; none when the room has no start step. */}
            {startRoom === null ? null : (
              <V4StartCard
                start={start}
                widths={startRoom.widths}
                freePlan={freePlan}
                catalog={catalog}
                locale={locale}
                offerIfCrisis={(text) => ask.offerCrisisHelp([text])}
                onMakeMyQuestion={makeMyQuestion}
                questionsShown={questions.length > 0}
                quotaLine={stepTwoWait}
                narrow={narrow}
                onPathsUsed={() => setAnswersFolded(true)}
                linking={linking}
                onLinking={setLinkingPath}
                empty={emptyJoined}
              />
            )}
          </div>

          <V4StartBar
            catalog={catalog}
            locale={locale}
            freePlan={freePlan}
            level={level}
            mode={mode}
            onMode={setMode}
            pathCount={startRoom === null ? null : plan?.paths.length ?? start.width}
            ticked={!listShown || startRoom === null ? null
              : <V4TickedPaths plan={plan} max={startPathsMax(startRoom.widths, freePlan)} asked={start.asked} catalog={catalog} locale={locale} />}
            sharePercent={noneTicked ? null : start.sharePercent}
            shareDelta={noneTicked ? null : start.shareDelta}
            typicalLine={noneTicked ? null : stepTwoTypical}
            impact={startRoom === null || noneTicked ? null : (
              <V4StartImpact
                catalog={catalog}
                quotaCatalog={billingCatalog}
                locale={locale}
                tone="slab"
                meter={stepTwoMeter}
                ready={readyLineOf((depthRooms[mode] ?? sharesRoom)?.start_step, stepTwoPaths)}
                noEstimate={sharesRoom !== null && stepTwoTypical === null && start.sharePercent === null}
                // The bar keeps the room of a meter still being read (a level or a depth just pressed, lines that now ask for a thing).
                // A phone's pinned bar draws no meter (it is in the drawer), so it keeps no room for one.
                hold={narrow ? null : impactHoldOf(depthRooms[mode], startRoom.widths.options, mode === "quick" ? "thorough" : "quick")}
              />
            )}
            state={barShows}
            onStart={() => { if (barShows === "SHOW_PATHS" && !helpFirstTwo) void showPaths(); else void pressStart("PERSON"); }}
            justAnswer={{ shown: !start.shaped, ready: barState === "READY" || justWaitsOnLists, onPress: () => { void pressJustAnswer(); } }}
            carryOnOffered={carryOnOffered}
            carryOn={carryOn}
            onCarryOn={setCarryOn}
            readyNote={start.justLanded && firstRowSeen === false}
            onReadyNote={goToFirstPath}
            publicNotice={publicNotice}
            above={<div className="ak-lines">{stepTwoAbove}</div>}
            linkPrompt={plan === null || linking === null ? null : <V4PathLinkPrompt plan={plan} linking={linking} catalog={catalog} onCancel={() => setLinkingPath(null)} />}
            narrow={narrow}
            textFocused={textFocused}
            helpFirst={helpFirstTwo}
          />
        </div>
      )}
      {ask.dialogs}
      {languageAtNext.dialog}
      {refusalAtNext.dialog}
      {leaveAsking ? (
        <V4LeaveQuestion question={t(catalog, leaveKey.current)} onStay={stayHere} onLeave={leaveHere} catalog={catalog} />
      ) : null}
    </>
  );
}
