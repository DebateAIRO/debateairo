import {
  PurposeAnswerSchema,
  START_STEP_NONE_REASONS,
  type AskClarifyResponse,
  type PurposeAnswer,
  type QuestionLanguageChoice,
  type SignedStartList,
  type SignedStartMenu,
  type StartCheck,
  type StartListsEvent,
  type StartStepNoneReason
} from "@debateai/contract";
import type { PathPlan } from "./pathPlan.js";
import type { QuestionBox } from "./questionBox.js";
import type { DigMode, ReadingLevel, V4Goal } from "./types.js";

/*
 * V4 start step, Task 76e (owner answer Q8; amended 4 Nov night by owner answer S1 A, saved-questions spec §3.5, §3.11): step 2
 * as the page keeps it, to open again exactly as it was with no AI call. Under S1 A the tab's history never holds it: the
 * account does (Task 76f saves it, and Pick up or a reload on step 2 hands it to the page's restore). Plain data only; nothing
 * here fetches, stores or keeps anything.
 */

/** How the reading had ended: the list landed, it is missing (with its reason), or the person left before either. */
export type V4StartEnd = "READY" | "NONE" | "LEFT_EARLY";

/**
 * Task 76m (saved-questions spec §3.2, "the combined questions already written"): the AI's words for one set of viewpoints put
 * together in this reading, by their members (combineMembersKey), with the combine's reference, character for character.
 */
export type V4StartWritten = Readonly<{ members: string; title: string; question: string; combineRef: string }>;

/**
 * Intent first (plan 2026-12-21, Task 7): the box material the lists were asked for when the person pressed "Show me the paths":
 * the question box's line as it stood and every answer sent with it (the ticked ones and the assumed ones), as posted.
 */
export type V4StartListsFor = Readonly<{ line: string; answers: readonly PurposeAnswer[] }>;

/**
 * The try a question's reading is: one random id per question, made by the page at Next and kept with the question (in the tab's own
 * history entry until the account keeps it, then in the kept copy), so a reload, or the same words typed again, go on under the same
 * one. `at`: when its AIs were last asked, by this device's clock (0: not known).
 */
export type V4StartTry = Readonly<{ id: string; at: number }>;

/** The answer to the language offer a reading was asked with: asked again with it, the server knows the request as the same one. */
export type V4StartChoice = Pick<QuestionLanguageChoice, "check_ref" | "choice">;

/**
 * How a kept reading that had not finished goes on when it is opened. LAND: its menu is there, so it only has to be shown. JOIN (a reload
 * or Pick up): its AIs were asked a few minutes ago, so the page listens to what they still write or have just written, and asks none.
 * ASK (the person pressed Next): the same request is sent, and the server asks only the AIs whose answers the copy does not hold. AGAIN:
 * the copy no longer stands on today's plan and the person pressed Next, so the words are read anew.
 */
export type V4StartGoOn = "LAND" | "JOIN" | "ASK" | "AGAIN";

/** The server remembers a reading for ten minutes from its first word; a page that counts from Next stays a minute inside that. */
export const START_JOIN_WITHIN_MS = 540_000;

/**
 * Step 2 as kept. `readLine` is the line the check read at Next: the person's words, or after an accepted language rewrite the
 * rewrite, whose words before it are then `check.original_question_line` (as Start sends the check). `clarify`: step 2's
 * questions as shown, so they come back without a call (null: none had come). `lists`: only the signed lists the menu does not
 * hold; `lateLists`: the late lists not merged yet. `plan` holds its Undo steps; a reading with no list keeps an empty one.
 * Task 76m: `written`, the AI's combined words of the reading, oldest first, also those of a combine undone since (absent: none).
 * Intent first (Task 7): `listsAsked`, whether "Show me the paths" had been pressed (false: the check passed and no list was asked,
 * so step 2 opens with the button and posts nothing; absent, a step 2 kept before the button: true), and `listsFor`, the material
 * the lists were asked for (absent or null: none known).
 */
export type V4StartKept = Readonly<{
  v: 1;
  readLine: string;
  box: QuestionBox;
  sentGoal: V4Goal;
  clarify: AskClarifyResponse | null;
  check: Readonly<{ ref: string; original_question_line?: string }>;
  menu: SignedStartMenu | null;
  lists: readonly SignedStartList[];
  lateLists: readonly SignedStartList[];
  end: V4StartEnd;
  noneReason?: StartStepNoneReason;
  plan: PathPlan;
  width: number;
  mode: DigMode;
  carryOn: boolean;
  written?: readonly V4StartWritten[];
  listsAsked?: boolean;
  listsFor?: V4StartListsFor | null;
  /** Absent in a copy kept before questions carried a try. */
  tried?: V4StartTry;
  choice?: V4StartChoice;
  /** Set as the copy is opened, never kept: how its reading goes on, and the level it is read at (startGoOnOf). */
  goOn?: Readonly<{ how: V4StartGoOn; level: ReadingLevel }>;
}>;

/** The question's language as the lists stream's check event names it. */
export type V4StartLanguage = Extract<StartListsEvent, { event: "check" }>["data"]["language"];

/**
 * The reading the server signed, as useStartPaths holds it once the check passed (Task 76f saves it beside the page's own
 * state): the check, the menu, every signed list the menu does not hold, how it ended (with the missing list's reason), the
 * line the check read, the level the lists were read at, and the check event's language and seats (null when the reading came
 * back from a kept step 2, which holds neither). Intent first (Task 7): whether the lists were asked ("Show me the paths"), and the
 * material they were asked for (null: not asked, or not known).
 */
export type V4StartReading = Readonly<{
  check: StartCheck;
  menu: SignedStartMenu | null;
  lateLists: readonly SignedStartList[];
  end: V4StartEnd;
  noneReason?: StartStepNoneReason;
  checkedLine: string;
  readingLevel: ReadingLevel;
  language: V4StartLanguage | null;
  seats: number | null;
  listsAsked: boolean;
  listsFor: V4StartListsFor | null;
  choice?: V4StartChoice;
}>;

/** The person's words a kept step 2 was read for: its check's own words before an accepted rewrite, else the line read. */
export function keptLineOf(kept: V4StartKept): string {
  return kept.check.original_question_line ?? kept.readLine;
}

/** The words with their spaces closed up, as one question typed twice is told. */
export function sameWords(line: string): string {
  return line.normalize("NFC").trim().replace(/\s+/gu, " ");
}

/** The same with their capitals closed up too: a question typed again in other capitals is the same one, unless the very words are kept as well. */
export function closedWords(line: string): string {
  return sameWords(line).toLocaleLowerCase();
}

/** Whether a kept reading's AIs were asked recently enough for the server to answer the same request from memory. */
export function startJoinable(kept: V4StartKept, now: number): boolean {
  const age = kept.tried === undefined || kept.tried.at === 0 ? -1 : now - kept.tried.at;
  // An accepted rewrite is asked for with the answer to its offer; without that answer the request would not be the same one.
  return age >= 0 && age < START_JOIN_WITHIN_MS && (kept.check.original_question_line === undefined || kept.choice !== undefined);
}

/**
 * How a kept reading goes on as it is opened; null: as it was kept. `pressed`: the person pressed Next on its words, the only thing that
 * ever asks an AI; a reload or Pick up only shows what is there or listens to what is still being written. `readable`: its references
 * still hold on today's plan. Intent first: a step 2 whose lists were never asked opens as it was kept, at "Show me the paths"; and only a
 * copy that holds the words and answers its lists were asked for can go on (one kept by the release before: read anew at Next).
 */
export function startGoOnOf(kept: V4StartKept, input: Readonly<{ pressed: boolean; readable: boolean; now: number }>): V4StartGoOn | null {
  if (!input.readable) return input.pressed ? "AGAIN" : null;
  if (kept.listsAsked === false || kept.end === "READY") return null;
  if (kept.menu !== null) return "LAND";
  if (kept.listsFor === undefined || kept.listsFor === null) return input.pressed ? "AGAIN" : null;
  if (input.pressed) return "ASK";
  // TRANSPORT: the page lost its connection, which says nothing about the AIs.
  if (kept.end === "NONE" && kept.noneReason !== "TRANSPORT") return null;
  return startJoinable(kept, input.now) ? "JOIN" : null;
}

function finiteTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** A try as kept (in the tab's history entry or the kept copy), else undefined: any other shape is simply not there. */
export function startTryOf(value: unknown): V4StartTry | undefined {
  const held = recordOf(value);
  return held !== null && words(held.id) && held.id.length <= 64 && finiteTime(held.at) ? { id: held.id, at: held.at } : undefined;
}

/** The answer to a language offer as kept, else undefined. */
export function startChoiceOf(value: unknown): V4StartChoice | undefined {
  const held = recordOf(value);
  return held !== null && words(held.check_ref) && (held.choice === "USE_REWRITE" || held.choice === "KEEP_MINE")
    ? { check_ref: held.check_ref, choice: held.choice } : undefined;
}

const ENDS: ReadonlySet<unknown> = new Set<V4StartEnd>(["READY", "NONE", "LEFT_EARLY"]);
const NONE_REASONS: ReadonlySet<unknown> = new Set<string>(START_STEP_NONE_REASONS);
const MODES: ReadonlySet<unknown> = new Set<DigMode>(["quick", "thorough"]);

function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Readonly<Record<string, unknown>> : null;
}

function words(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function arrays(held: Readonly<Record<string, unknown>> | null, ...keys: readonly string[]): boolean {
  return held !== null && keys.every((key) => Array.isArray(held[key]));
}

/**
 * A kept step 2 the page can read, else null: another `v`, a missing member or a member of the wrong kind (the page then
 * behaves as Task 76c says: step 1 with the words). A list that is READY holds its menu. The members' insides (the menu, the
 * lists, the plan's paths) are the page's and the server's own shapes, checked again by the server at Start.
 */
export function startKeptOf(value: unknown): V4StartKept | null {
  const kept = recordOf(value);
  if (kept === null || kept.v !== 1 || !words(kept.readLine)) return null;
  const box = recordOf(kept.box);
  if (box === null || typeof box.text !== "string" || !Array.isArray(box.placed) || !arrays(recordOf(kept.sentGoal), "answers")) return null;
  const clarify = recordOf(kept.clarify);
  if (kept.clarify !== null && (clarify === null || (clarify.source !== "AI" && clarify.source !== "NONE"))) return null;
  const check = recordOf(kept.check);
  if (check === null || !words(check.ref) || (check.original_question_line !== undefined && !words(check.original_question_line))) return null;
  const menu = recordOf(kept.menu);
  if (kept.menu !== null && (menu === null || recordOf(menu.menu) === null)) return null;
  if (!Array.isArray(kept.lists) || !Array.isArray(kept.lateLists) || !ENDS.has(kept.end)) return null;
  if (kept.end === "READY" && kept.menu === null) return null;
  if (kept.noneReason !== undefined && !NONE_REASONS.has(kept.noneReason)) return null;
  const plan = recordOf(kept.plan);
  if (!arrays(plan, "paths", "more", "undo", "selected") || typeof plan?.width !== "number") return null;
  if (typeof kept.width !== "number" || !Number.isSafeInteger(kept.width) || kept.width < 1) return null;
  if (!MODES.has(kept.mode) || typeof kept.carryOn !== "boolean") return null;
  if (kept.written !== undefined && (!Array.isArray(kept.written) || !kept.written.every(writtenWords))) return null;
  if (kept.listsAsked !== undefined && typeof kept.listsAsked !== "boolean") return null;
  // Intent first (Task 7 review): damaged material the lists were asked for is a step 2 whose lists were not asked yet: it opens at
  // "Show me the paths" (a new press asks them again) instead of failing later at a merge that cannot read its answers.
  if (kept.listsFor !== undefined && kept.listsFor !== null && !listsForWords(kept.listsFor)) {
    return { ...(value as V4StartKept), menu: null, lists: [], lateLists: [], end: "LEFT_EARLY", listsAsked: false, listsFor: null };
  }
  return value as V4StartKept;
}

/** Intent first (Task 7): the material the lists were asked for, its line words and each answer one the contract reads. */
function listsForWords(value: unknown): boolean {
  const held = recordOf(value);
  return held !== null && words(held.line) && Array.isArray(held.answers)
    && held.answers.every((answer: unknown) => PurposeAnswerSchema.safeParse(answer).success);
}

/** Task 76m: one entry of the AI's combined words, every member a text. */
function writtenWords(value: unknown): boolean {
  const written = recordOf(value);
  return written !== null && typeof written.members === "string" && typeof written.title === "string"
    && typeof written.question === "string" && typeof written.combineRef === "string";
}
