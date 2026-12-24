"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ContractHttpError,
  QuestionNotStartedSchema,
  START_PATHS_STALE,
  START_STEP_LIMITS,
  startListNosOfMenu,
  type PurposeAnswer,
  type QuestionLanguageChoice,
  type QuestionLanguageOffer,
  type SignedStartList,
  type SignedStartMenu,
  type SiteLanguage,
  type StartCombineMember,
  type StartCombineRequest,
  type StartCombineResponse,
  type StartCheckEvent,
  type StartCheckRequest,
  type StartFitRequest,
  type StartFitResponse,
  type StartListsEvent,
  type StartListsRequest,
  type StartMergeRequest,
  type StartMergeResponse,
  type StartPaths,
  type StartStepNoneReason,
  type StartStepRoom
} from "@debateai/contract";
import { contractClient } from "../contractClient.js";
import { throughSignIn, type SignInPurpose } from "../signInAgain.js";
import { signInHasEnded } from "../signInEnded.js";
import { saying } from "./beforeStartId.js";
import { SHARE_DELTA_SHOW_MS, startPathsShare } from "./money.js";
import {
  combineMembersKey,
  isOwnMembersKey,
  isPersonPath,
  pathPlanChanged,
  pathPlanCombineMembers,
  pathPlanFromMenu,
  pathPlanFromMenuForPurpose,
  pathPlanMembersKey,
  pathPlanWithOwnFrom, type PathPlanCarried,
  pathPlanOwnWords,
  pathPlanReduce,
  pathPlanToStartPaths,
  pathPlanToWrite,
  pathPlanWidthFor,
  pathPlanWithRevision,
  type PathPlan,
  type PathPlanAction,
  type PathPlanRefusal
} from "./pathPlan.js";
import {
  keptLineOf, type V4StartChoice, type V4StartEnd, type V4StartKept, type V4StartLanguage, type V4StartListsFor, type V4StartReading, type V4StartWritten
} from "./startKept.js";
import type { ReadingLevel, V4StartHandOver } from "./types.js";
import { useBrowserLayoutEffect } from "./useBrowserLayoutEffect.js";

/*
 * V4 start step, Task 70 (spec 2026-11-03 §2 items 1-3 and "When the list is missing"; chat-start-waits-for-paths, read-d6,
 * read-d2, choose-d2, read-d4, choose-d1, choose-f10, choose-f11, choose-f3, choose-f22, ask-f7; owner answers Q8 and Q10):
 * the start card's hook. Plain words:
 *  - The lists are read once, for the line posted at Next (the read line; after an accepted language rewrite, the rewrite).
 *    One lists post; the check, the language offer or the refusal come first; then the lists as each AI answers, the cut,
 *    and one merge of the lists in by then, with the person's answers as they are at that moment (never `matters`: the
 *    step-2 box is gone, answer Q4). The menu becomes the plan the person shapes (pathPlan.ts).
 *  - Nothing on step 2 is read again: the box is read only when the lists are asked (Task 7). A new read line (Back, new
 *    words, Next) stops the reading and starts over; the same line asks nothing again. Becoming inactive never stops a reading; only a new line, leaving
 *    the page (unmount) and the page's own give-up do.
 *  - Start waits for the paths (chat answer "Early Start"; answer Q10 greys "Just answer it" the same way): greyed while the
 *    AIs read and merge, after a refusal, on a stale reading, while offline, when the quota is used up, and while the plan
 *    holds more paths than the room's widest (answer Q8: after a site update, combine or remove down to it). With no list
 *    Start works and the debate chooses its own paths; the card says why the list is missing in one line.
 *  - Never hangs: the page gives up 5 s after the server's own limit (the 215-second line), and a merge that never answers
 *    ends the same way. The suggestions never go out of date by time: there is no lifetime and no timer on them (answer
 *    Q8). STALE comes only from a 409 START_PATHS_STALE (markStale, or a merge, combine or fit answered so).
 * Task 71 (read-d2, choose-d2, choose-f4, owner answer Q8, ask-f13, read-f1):
 *  - Late lists, and lists a CODE fallback left out, are merged in by late merges, one at a time, with the menu so far; their
 *    new paths go to the end of "+ N more", marked new, and never onto the list. Lists wait while there is no menu yet or a
 *    late merge runs, and go with Start (late_lists) until merged. A late merge that brings nothing is asked once more with
 *    the same lists; none after revision 9.
 *  - No change of the list asks an AI, linking and Undo included. Only the person's "Write the joined path" does, one combine call
 *    for that path, and Start, one for each linked path with no words of the person's and none of an AI's for the paths it now
 *    has. The AI's words are kept in the page's memory for this reading, so linking the same paths again asks nothing. No words,
 *    a failure or the combine wait: the joined words stay (FALLBACK), and the next time asks again.
 *  - A stale reading starts no new call (the calls already asked finish), and is read again on Back, then Next (read-f1).
 *  - "Use my words instead" (ask-f13): after an accepted rewrite, the person's own words are read fresh with KEEP_MINE.
 * Task 76e (owner answers Q8 and S1 A; saved-questions spec §3.5): a kept step 2 (`kept`, from the account through the page's
 * restore) opens as it was, READY with its menu, lists and plan, or NONE (also when the person had left before the list),
 * and posts nothing: no lists, no merge, no combine. A path still being written is one with no words yet again (no call) and
 * nothing is left picked. `reading` is what the server signed for this reading, which
 * Task 76f saves.
 * Intent first (plan 2026-12-21, Task 7; spec §5 step 2 and §6 part 2; owner: "the paths are not waiting for the clarifying
 * questions"): Next posts only the check (`startPathCheck`: the check, the language offer or the refusal), and the reading waits at
 * CHECKED with no list asked. The lists are posted by `requestLists()` ("Show me the paths"), with the question box as it stands
 * then and every answer sent with it (`box`), frozen into `listsFor`: a later change of the box resets nothing, and the merges
 * read those answers, the ones the lists were written for. The language choice ("Use", "Use my words instead") posts the check
 * again, never the lists. A lists call refused START_PATHS_STALE (its check signed under another plan, or naming no try: checks have no
 * lifetime; final review A7) asks the check again
 * silently and the lists once more; a second refusal makes the reading STALE. A kept step 2 whose lists were not asked opens at
 * CHECKED and posts nothing.
 * Intent first (plan 2026-12-21, Task 8; spec §6 part 2): once a list stands, a box or answers that differ from the material it was
 * written for (`answersChanged`, compared as the server's box hash compares them) let `writeAgain()` post the lists again with the
 * material as it stands, under the same check (it counts again). The old menu stays usable, and Start with it, until the new one
 * lands and replaces it (with its lists, its late lists and its material; the person's shaping of the old list goes with it). While a
 * Start is pressed (`holdMenu`) the new menu waits, so the debate starts with the list the person saw. The lists call may refuse the
 * question and its answers, or find its check unavailable, before any `check` event: on the first press the reading goes back to
 * CHECKED with the refusal (or stays NONE, where "Show me the paths" may ask again), on "write again" the old menu stays with the
 * refusal and the line comes back. A 409 START_PATHS_STALE asks the check again silently once, as for the first press.
 * Every call is the contract client's; nothing is kept in the browser.
 * Going on after a reload:
 *  - A kept step 2 whose reading had not finished goes on from where it was (`kept.goOn`, startGoOnOf): its menu is shown, the page
 *    listens to the AIs that still write (`join_only`: such a page asks none, and with nothing to hear it shows step 2 as it was kept), or,
 *    when the person pressed Next, the same request is sent and the server asks only for what is missing. All of it only once the person
 *    had pressed "Show me the paths": a kept step 2 whose lists were not asked opens at CHECKED, with nothing asked and nothing to hear.
 */

/** The page's waits: the server's START_STEP_TIMING plus 5 s each (the page cannot import packages/map; a unit test pins them). */
export const START_PAGE_WAITS = Object.freeze({
  /** The lists stream's whole life (210 s) plus 5 s: "The AIs are taking too long." */
  giveUpMs: 215_000,
  mergeMs: 50_000,
  lateMergeMs: 35_000,
  combineMs: 20_000,
  fitMs: 15_000,
  /** Task 69: a share change shows its grey "−3%" this long. */
  deltaShowMs: SHARE_DELTA_SHOW_MS,
  /** The bar's "Your paths are ready ↓" (Task 75). */
  readyNoteMs: 4_000
} as const);

/** Intent first (Task 7): CHECKED, the check passed and no list has been asked yet ("Show me the paths" asks them). */
export type StartCardPhase =
  "OFF" | "IDLE" | "CHECKING" | "LANGUAGE_CHOICE" | "CHECKED" | "READING" | "MERGING" | "READY" | "NONE" | "REFUSED" | "STALE";
/** Why the list is missing, as one line (choose-f11, choose-f3). */
export type StartNoneLine = "PASSING" | "NOT_OFFERED" | "QUOTA" | "OFFLINE" | "SIGNED_OUT" | "TOO_SLOW" | "BUSY";

export type V4StartCardState = Readonly<{
  phase: StartCardPhase;
  /** The AIs' answers so far, for the dots (read-d4, choose-d1): seats, never items. Null before the check. */
  progress: Readonly<{ answered: number; of: number }> | null;
  plan: PathPlan | null;
  menu: SignedStartMenu | null;
  dispatch(action: PathPlanAction): PathPlanRefusal | null;
  languageOffer: QuestionLanguageOffer | null;
  chooseLanguage(choice: "USE_REWRITE" | "KEEP_MINE"): void;
  /**
   * The check's refusal (REFUSED). Intent first (Task 8): also the lists call's own refusal of the question with its answers, at
   * CHECKED (the first press) or at READY ("write again", the old menu kept); a new press clears it.
   */
  refusal: ContractHttpError | null;
  sharePercent: number | null;
  shareDelta: number | null;
  startReady: boolean;
  online: boolean;
  /**
   * `forPurpose`: the person said what the answer is for, so when the AIs choose, at least one path run looks from a practical or
   * "what it means for you" angle when the menu has one (pathPlanFromMenuForPurpose). Never read when the person chose the paths.
   */
  handOver(input: Readonly<{ chosenBy: "PERSON" | "AIS"; questionLine: string; forPurpose?: boolean }>): Promise<V4StartHandOver>;
  width: number;
  noneReason: StartStepNoneReason | null;
  noneLine: StartNoneLine | null;
  /** The line the check read (the read line, or the accepted rewrite); every pre-Start call sends it. */
  checkedLine: string | null;
  fitOwn(text: string): Promise<string | null>;
  markStale(): void;
  /** The room's widest when the plan holds more paths (Free 3); null otherwise. */
  narrowedTo: number | null;
  lateLists: readonly SignedStartList[];
  lateIdeas: number;
  justLanded: boolean;
  /**
   * ask-f13: after chooseLanguage("USE_REWRITE") only, the person's own words (the offer's original line), which the page
   * then passes as questionLine; they are read fresh with KEEP_MINE (a new reading; the offer does not come back). Else null.
   */
  keepMyWords(): string | null;
  /** The person shaped the list (a change on the Undo stack, or a path of their own): the page's leave rule (Task 76c). */
  shaped: boolean;
  /** Task 76e: what the server signed for this reading once the check passed (Task 76f saves it); null before the check. */
  reading: V4StartReading | null;
  /**
   * Task 76m (saved-questions spec §3.2): the AI's combined words of this reading, oldest first, also those of a combine undone
   * since, which neither the plan nor its Undo steps hold (Task 76f saves them, so Undo and combine again stays free after Pick up).
   */
  written: readonly V4StartWritten[];
  /** The linked paths an AI's words are here for, or on their way, by pathPlanMembersKey: asking for them again counts nothing. */
  asked: ReadonlySet<string>;
  /**
   * Intent first (Task 7, "Show me the paths"): at CHECKED, posts the lists with the box as it is now (`box`), frozen into
   * `listsFor`; in any other phase it does nothing.
   */
  requestLists(): void;
  /** The box material the lists were asked for, frozen at the press; null before it. */
  listsFor: V4StartListsFor | null;
  /** Intent first (Task 8): a list stands (READY) and the box or the answers differ from the material it was written for. */
  answersChanged: boolean;
  /**
   * Intent first (Task 8, "Write the paths again for your new answers"): with answers changed and no write-again running, posts the
   * lists with the box as it is now, under the same check; the new menu replaces the old one when it lands. Else it does nothing.
   */
  writeAgain(): void;
  /** Intent first (Task 8): the lists are being written again (the old menu stays usable until the new one lands). */
  writingAgain: boolean;
  /**
   * Intent first (Task 8 review): why the last write-again brought no new list, when an existing line says it truly with the old
   * list standing: signed out, offline, or the quota used up (`againLineOf`). Null otherwise (and while one runs).
   */
  againLine: StartNoneLine | null;
  /** The last write-again ended with no new list, for a reason no line above says and no refusal screen: the old list stands. */
  againNothing?: boolean;
  /**
   * Task 8 review, rounds 2 and 3: how many of the person's own paths the last list written again carried as nothing because their
   * own words were all carried already in another (a true duplicate: Start sends the same own words once). Room never leaves one
   * out. A line says it only for `ownTwice`.
   */
  ownLeftOut: number;
  /** That list left out one of exactly two own paths that said the same (PathPlanCarried); until the person changes the list. */
  ownTwice?: boolean;
  /** Whether the card waits for a reading this page only hears (it came back and asked nothing itself): the person's own Next then asks. */
  onlyHears?(): boolean;
}>;

/**
 * `questionLine` is the line posted at Next (the check reads it; every signature stays on it). Task 76e: `kept`, step 2 as
 * kept, opens a reading of its own for its line (the person's words: `check.original_question_line`, else `readLine`) when the
 * page reads that line, and posts nothing; a new kept step 2 (another object) opens again. Intent first (Task 7): `box`, the
 * question box as it stands (its line) and every answer the page would send with it (the ticked ones and the assumed ones), live;
 * read only when the lists are asked (`requestLists`).
 */
export type V4StartPathsInput = Readonly<{
  active: boolean;
  questionLine: string;
  siteLanguage: SiteLanguage;
  readingLevel: ReadingLevel;
  box: Readonly<{ line: string; answers: readonly PurposeAnswer[] }>;
  room: StartStepRoom | null;
  /** The site answered that it has no start step (a `room` that is null may also only be unread). Absent: not known. */
  noStartStep?: boolean;
  /** The start step whose shares are said, when it is not `room`'s (null: none may be said yet); absent: `room`. */
  shareRoom?: StartStepRoom | null;
  freePlan: boolean;
  kept?: V4StartKept;
  /** Which question its check, and so its lists, are asked for (lib/v4/beforeStartId.ts); absent: none is said. */
  beforeStartId?: string;
  /** Intent first (Task 8): a Start is pressed (its Undo window or its send): a menu written again waits until this is false. */
  holdMenu?: boolean;
  /**
   * Task 8 review, round 2: the page's own sign-in signal (its session read says signed in). When it turns signed in again, the
   * signed-out line of a write-again goes. Leave it out where the page has none.
   */
  signedIn?: boolean;
}>;

type ReadingPhase = Exclude<StartCardPhase, "OFF" | "IDLE">;
/** One reading of one read line: what the card shows. Immutable; every change goes through `commit`. */
type Reading = Readonly<{
  line: string;
  phase: ReadingPhase;
  progress: Readonly<{ answered: number; of: number }> | null;
  checkRef: string | null;
  checkedLine: string | null;
  /** After USE_REWRITE: the person's own words, sent back as the check's original_question_line. */
  originalLine: string | null;
  /**
   * After USE_REWRITE: the offer's check and the person's own words, for "Use my words instead" (ask-f13). Task 76e: a kept
   * step 2 keeps no offer, so its check is null there and the person's words are read fresh with no choice.
   */
  rewrite: Readonly<{ checkRef: string | null; original: string }> | null;
  /** The language choice is made for this reading: an offer is not shown again. */
  choiceMade: boolean;
  languageOffer: QuestionLanguageOffer | null;
  refusal: ContractHttpError | null;
  lists: readonly SignedStartList[];
  late: readonly SignedStartList[];
  merging: boolean;
  menu: SignedStartMenu | null;
  plan: PathPlan | null;
  /**
   * How many paths the person asked for while the list was still being read (null: they did not, or it has landed). The list lands
   * at this width, and the bar shows it until then; without it a press before the list is there would be lost.
   */
  wantedWidth: number | null;
  /** Every path key the plan held when it landed: late ideas count from here. */
  landedKeys: readonly string[];
  noneReason: StartStepNoneReason | null;
  noneLine: StartNoneLine | null;
  justLanded: boolean;
  /** Task 76e: the level the lists were read at, and the check event's language and seats (null for a kept step 2). */
  level: ReadingLevel;
  language: V4StartLanguage | null;
  seats: number | null;
  /** Task 76e: a kept step 2 whose AIs had not finished when the person left (NONE on the card, LEFT_EARLY when saved). */
  leftEarly: boolean;
  /** The answer to the language offer the lists were asked with (undefined: no offer). */
  choice: V4StartChoice | undefined;
  /** The lists a kept reading came with, until the stream gives them again: saved with it, so a reload in between loses none. */
  carried: readonly SignedStartList[];
  /** Task 76m: the run's `written` as it stands, for the card's state (every change to it goes through `commit`). */
  written: readonly V4StartWritten[];
  /** The linked paths an AI is being asked to write now, by their members. */
  asking: readonly string[];
  /** Intent first (Task 7): the lists were asked ("Show me the paths"), and the box material they were asked for (null: not known). */
  listsAsked: boolean;
  listsFor: V4StartListsFor | null;
  /** Intent first (Task 8): the lists being written again, beside the menu that stands (null: none). */
  again: Again | null;
  /** Intent first (Task 8 review): the line for the last write-again that brought nothing (`againLineOf`), else null. */
  againLine: StartNoneLine | null;
  /** The last write-again brought nothing, and neither `againLine` nor a refusal says why. */
  againNothing: boolean;
  /** `ownTwice` of the last list written again. */
  ownTwice: boolean;
  /** Task 8 review, rounds 2 and 3: the person's own paths the last write-again carried as nothing, being true duplicates. */
  ownLeftOut: number;
}>;
/**
 * Intent first (Task 8): one "write again": its number, the material it was asked for, its lists and late lists so far, whether its
 * merge runs, and its menu when it landed while a Start was pressed (it replaces the old one once the press is over).
 */
type Again = Readonly<{
  no: number; listsFor: V4StartListsFor; lists: readonly SignedStartList[]; late: readonly SignedStartList[]; merging: boolean;
  landed: SignedStartMenu | null;
  /**
   * Task 8 review, round 2: the check a silent re-check signed for this write-again. It stays here, never in the reading, until the
   * new menu replaces the old one (the old menu goes at Start with the old check, whatever becomes of the write-again).
   */
  check: CheckSigned | null;
}>;
/** A signed check as the check event gives it: its reference, the question's language and the seats. */
type CheckSigned = Extract<StartCheckEvent, { event: "check" }>["data"];
type Timer = ReturnType<typeof setTimeout>;
/** The AI's words for a set of viewpoints put together, with its combine reference (Task 71). */
type Written = Readonly<{ title: string; question: string; combineRef: string }>;
/**
 * The running side of a reading: its one AbortController, its timers, and the number of its latest lists post (a reading
 * posts again after the language choice; the earlier stream's last callbacks are then ignored). Task 71: the late merges
 * and the combines, each call with its own stop (stopped too with the reading) and its own wait.
 */
type Run = {
  readonly controller: AbortController; posts: number; giveUp: Timer | null; merge: Timer | null; landed: Timer | null;
  /** Intent first (Task 7): the latest check this reading posted (asked again, as it was, when a lists call finds it stale). */
  checkRequest: StartCheckRequest | null;
  /** The waits of the late merges and combines being asked. */
  readonly waits: Set<Timer>;
  /** A late merge is being asked (one at a time). */
  lateBusy: boolean;
  /** Lists a late merge was asked about: asked about again only together with a list that came after. */
  readonly lateAsked: Set<number>;
  /** The AI's combined words in this reading, by combineMembersKey (AI answers only). */
  readonly written: Map<string, Written>;
  /** The combines being asked, by path key: the members they were asked for. */
  readonly combining: Map<string, Readonly<{ members: string; call: AbortController }>>;
  /**
   * Intent first (Task 8): the latest write-again's number and its stream's stop; `swapped` once its menu replaced the old one (its
   * stream then feeds the reading's late lists). `menus` counts the menus that replaced one, so an older menu's late merge is let go.
   */
  again: { readonly no: number; call: AbortController; swapped: boolean } | null;
  againNo: number;
  againGiveUp: Timer | null;
  againMerge: Timer | null;
  menus: number;
  /** A kept reading that goes on by asking, until the room is read and it has asked; and the level such a reading was read at. */
  goOn: Readonly<{ how: "JOIN" | "ASK"; kept: V4StartKept }> | null;
  level: ReadingLevel | null;
  /** A page that came back: the kept step 2 it listens for, and shows again when there is nothing to hear. It asks no AI by itself. */
  joining: V4StartKept | null;
};

/** The phases a call is being answered in (CHECKED waits for the person, not for a call). */
const WAITING: ReadonlySet<ReadingPhase> = new Set(["CHECKING", "READING", "MERGING"]);
/** The phases in which a list may still land (a language offer goes back to the check when answered; CHECKED waits for the press). */
const MAY_STILL_LAND: ReadonlySet<ReadingPhase> = new Set(["CHECKING", "LANGUAGE_CHOICE", "CHECKED", "READING", "MERGING"]);
const NO_WRITTEN: readonly V4StartWritten[] = Object.freeze([]);
const NO_ASKING: readonly string[] = Object.freeze([]);
const NONE_ASKED: ReadonlySet<string> = new Set();

function freshReading(line: string, choiceMade: boolean, level: ReadingLevel): Reading {
  return {
    line, phase: "CHECKING", progress: null, checkRef: null, checkedLine: null, originalLine: null, rewrite: null, choiceMade,
    languageOffer: null, refusal: null, lists: [], late: [], merging: false, menu: null, plan: null, wantedWidth: null, landedKeys: [],
    noneReason: null,
    noneLine: null, justLanded: false, level, language: null, seats: null, leftEarly: false, choice: undefined, carried: NO_LISTS, written: NO_WRITTEN, asking: NO_ASKING,
    listsAsked: false, listsFor: null, again: null, againLine: null, againNothing: false, ownLeftOut: 0, ownTwice: false
  };
}

/** Intent first (Task 8): the box material as the lists are posted with it: the box's line (or the checked line, the box empty) and the answers. */
function materialOf(box: V4StartPathsInput["box"], reading: Reading): V4StartListsFor {
  const line = box.line.trim().length > 0 ? box.line : reading.checkedLine ?? reading.line;
  return Object.freeze({ line, answers: Object.freeze([...box.answers]) });
}

/**
 * Intent first (Task 8): the same material as the server's box hash reads it (startBoxHashOf): the line trimmed, and each answer's
 * question, answer, `assumed`, `result` and `brief`, in order (never `cares`).
 */
function sameMaterial(one: V4StartListsFor, other: V4StartListsFor): boolean {
  if (one.line.trim() !== other.line.trim() || one.answers.length !== other.answers.length) return false;
  return one.answers.every((answer, at) => {
    const held = other.answers[at]!;
    return answer.question === held.question && answer.answer === held.answer && (answer.assumed === true) === (held.assumed === true)
      && (answer.result === true) === (held.result === true) && (answer.brief ?? null) === (held.brief ?? null);
  });
}

/** Task 76m: a run's AI combined words as the card's state shows them, oldest first. */
function writtenOf(written: ReadonlyMap<string, Written>): readonly V4StartWritten[] {
  return Object.freeze([...written].map(([members, words]) => ({ members, ...words })));
}

/**
 * Task 76e (saved-questions spec §3.5): the kept plan as it opens. A path still being written takes the person's own words again, or
 * the joined ones (no call: writing it again is the person's choice, or Start's, and is counted), with no failure told, as it was
 * only stopped; and nothing stays picked. One whose words are in the kept step 2 (`written`) has them at once. Neither is an Undo step.
 */
function settledPlan(plan: PathPlan, written: ReadonlyMap<string, Written>): PathPlan {
  const writing = [...plan.paths, ...plan.more].filter((path) => path.wording === "WRITING");
  const answered = writing.reduce((held, path) => {
    const words = written.get(pathPlanMembersKey(path));
    return pathPlanReduce(held, words === undefined ? { type: "COMBINE_FAILED", key: path.key, quiet: true }
      : { type: "COMBINE_WRITTEN", key: path.key, ...words }).plan;
  }, plan);
  return pathPlanReduce(answered, { type: "CLEAR_SELECTION" }).plan;
}

/** The kept plan with whatever its menu brings that it has not shown: the server may have finished a late list after the page had gone. */
function planOfKept(kept: V4StartKept): PathPlan {
  const plan = settledPlan(kept.plan, keptWritten(kept));
  if (kept.menu === null) return plan;
  try {
    return pathPlanWithRevision(plan, kept.menu.menu);
  } catch {
    return plan;
  }
}

/** The kept menu as it lands for the first time, at the width the bar showed; null for a menu the page cannot shape. */
function landedPlan(kept: V4StartKept, freePlan: boolean): PathPlan | null {
  if (kept.menu === null) return null;
  try {
    return pathPlanFromMenu(kept.menu.menu, freePlan ? Math.min(kept.width, START_STEP_LIMITS.freePathsMax) : kept.width, freePlan);
  } catch {
    return null;
  }
}

/**
 * Task 76e: a kept step 2 as this hook's reading of `line`. READY with its menu, lists and plan (every path counted as landed, so
 * no late ideas are announced and no ready note shows); NONE with its reason's line; LEFT_EARLY as NONE on the card (Start works,
 * and the debate chooses its own paths), still LEFT_EARLY in `reading`. Nothing is asked from here. Task 76m: `written`, the AI's
 * combined words the restored run knows (keptWritten). Intent first (Task 7): a kept step 2 whose lists were not asked opens at
 * CHECKED ("Show me the paths" asks them, under the kept check); one kept before the button (no `listsAsked`) had them asked.
 */
function keptReading(kept: V4StartKept, line: string, level: ReadingLevel, written: readonly V4StartWritten[], freePlan: boolean): Reading {
  const original = kept.check.original_question_line ?? null;
  const listsAsked = kept.listsAsked !== false;
  const landing = listsAsked && kept.goOn?.how === "LAND" ? landedPlan(kept, freePlan) : null;
  const ready = landing !== null || (listsAsked && kept.end === "READY" && kept.menu !== null);
  const plan = landing ?? (ready ? planOfKept(kept) : null);
  const reason = kept.noneReason ?? null;
  if (!listsAsked) {
    return {
      ...freshReading(line, true, level), phase: "CHECKED", checkRef: kept.check.ref, checkedLine: kept.readLine, originalLine: original,
      rewrite: original === null ? null : { checkRef: null, original }, choice: kept.choice, written
    };
  }
  return {
    listsAsked, listsFor: kept.listsFor ?? null,
    line, phase: ready ? "READY" : "NONE", progress: null, checkRef: kept.check.ref, checkedLine: kept.readLine, originalLine: original,
    rewrite: original === null ? null : { checkRef: null, original }, choiceMade: true, languageOffer: null, refusal: null, again: null, againLine: null, againNothing: false, ownLeftOut: 0, ownTwice: false,
    lists: [...kept.lists], late: [...kept.lateLists], merging: false, menu: ready ? kept.menu : null, plan, wantedWidth: null,
    landedKeys: plan === null ? [] : [...plan.paths, ...plan.more].map((path) => path.key),
    noneReason: ready || kept.end === "LEFT_EARLY" ? null : reason,
    noneLine: ready ? null : kept.end === "LEFT_EARLY" || reason === null ? "PASSING" : noneLineOf(reason),
    justLanded: false, level, language: null, seats: null, leftEarly: !ready && kept.end === "LEFT_EARLY",
    choice: kept.choice, carried: NO_LISTS, written, asking: NO_ASKING
  };
}

/**
 * A kept reading as it goes on by asking: its lists were asked, so it reads as when the person left; its lists stay with it until they
 * come again.
 */
function goingOnReading(kept: V4StartKept, line: string, level: ReadingLevel, written: readonly V4StartWritten[]): Reading {
  return {
    ...keptReading(kept, line, level, written, false), phase: "READING", noneReason: null,
    noneLine: null, leftEarly: false, wantedWidth: kept.width, lists: [], late: [],
    carried: [...kept.lateLists]
  };
}

/**
 * Review (wave 16; saved-questions spec §3.2, "the combined questions already written, so that Undo and combine again stays
 * free"): the AI's combined words a kept plan holds, on the list, under "+ N more" and in every Undo step, by their members, so
 * the restored reading knows them as the reading that wrote them did: combining the same paths again after Undo takes them at
 * once, with no call. The plan's own paths win over its Undo steps. Task 76m: first the words the kept step 2 carries itself
 * (`written`, also those of a combine undone before the save, which neither the plan nor its Undo steps hold); the plan wins.
 */
function keptWritten(kept: V4StartKept): ReadonlyMap<string, Written> {
  const written = new Map<string, Written>();
  for (const { members, title, question, combineRef } of kept.written ?? []) written.set(members, { title, question, combineRef });
  const { plan } = kept;
  for (const step of [...plan.undo, plan]) {
    for (const path of [...step.paths, ...step.more]) {
      // A linked path keeps the AI's words also under the person's own: they are for these members only while they are not out of date.
      const ai = path.linked?.ai ?? null;
      const inDate = ai !== null && path.linked!.from.length === ai.paths.length && path.linked!.from.every((one) => ai.paths.includes(one.key));
      const words = path.wording === "COMBINED" && path.combineRef !== null ? { title: path.title, question: path.question, combineRef: path.combineRef }
        : inDate ? { title: ai.title, question: ai.question, combineRef: ai.combineRef } : null;
      if (words !== null) written.set(pathPlanMembersKey(path), words);
    }
  }
  return written;
}

/**
 * Task 76e: how a reading ended, as saved: READY with a list (a stale reading keeps its paths, so it counts as READY when it
 * holds a menu); NONE with no list; LEFT_EARLY while the AIs were still reading, or a kept step 2 left before its list (intent
 * first, Task 7: also checked with no list asked, which `listsAsked` tells apart).
 */
function endOf(reading: Reading): V4StartEnd {
  if (reading.phase === "READY" || (reading.phase === "STALE" && reading.menu !== null)) return "READY";
  return reading.phase === "NONE" && !reading.leftEarly ? "NONE" : "LEFT_EARLY";
}

function freshRun(): Run {
  return { controller: new AbortController(), posts: 0, giveUp: null, merge: null, landed: null, checkRequest: null, waits: new Set(),
    lateBusy: false, lateAsked: new Set(), written: new Map(), combining: new Map(), again: null, againNo: 0, againGiveUp: null,
    againMerge: null, menus: 0, goOn: null, level: null, joining: null };
}

/** One call's own stop: by its own wait, and with the whole reading. */
function callOf(run: Run): AbortController {
  const call = new AbortController();
  if (run.controller.signal.aborted) call.abort();
  else run.controller.signal.addEventListener("abort", () => { call.abort(); }, { once: true });
  return call;
}

/** The page's own limit on one answer: `stop` lets it stand still, `again` starts it anew. */
type PressWait = Readonly<{ stop: () => void; again: () => void }>;

/**
 * One call of a press. When its sign-in has ended, the person is asked to sign in over the page and the call goes once more after it; the
 * page's own limit on the answer (`wait`, running when this is called) stands still meanwhile and starts again with that second send. What
 * the page asks by itself (a page that only listens, a late merge) never comes here: only a press asks for a sign-in.
 */
export function sentByPress<T>(call: () => Promise<T>, wait: PressWait, purpose?: SignInPurpose): Promise<T> {
  let sent = false;
  return throughSignIn(async () => {
    if (sent) wait.again();
    sent = true;
    try {
      return await call();
    } catch (failure) {
      if (signInHasEnded(failure)) wait.stop();
      throw failure;
    }
  }, purpose === undefined ? {} : { purpose });
}

/** One call's wait, cleared with the reading's timers. */
function waitOn(run: Run, ms: number, then: () => void): Timer {
  const timer = setTimeout(() => {
    run.waits.delete(timer);
    then();
  }, ms);
  run.waits.add(timer);
  return timer;
}

function clearWait(run: Run, timer: Timer): void {
  clearTimeout(timer);
  run.waits.delete(timer);
}

/** The path being written with this key, on the list or in more, when it still holds the members its call was asked for. */
function writingWith(plan: PathPlan, key: string, members: string): boolean {
  const path = [...plan.paths, ...plan.more].find((one) => one.key === key && one.wording === "WRITING");
  return path !== undefined && pathPlanMembersKey(path) === members;
}

/** The server's reason as the card's one line: not offered here, the quota used up, too slow, or a passing fault. */
function noneLineOf(reason: StartStepNoneReason): StartNoneLine {
  if (reason === "OFF" || reason === "NOT_ASKED") return "NOT_OFFERED";
  if (reason === "POOL_EMPTY") return "QUOTA";
  if (reason === "DEADLINE") return "TOO_SLOW";
  return "PASSING";
}

function isStale(error: unknown): boolean {
  return error instanceof ContractHttpError && error.status === 409 && error.serverCode === START_PATHS_STALE;
}

function isAbort(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error && (error as { name: unknown }).name === "AbortError";
}

function browserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** A failed call as the card's missing-list line (choose-f11): signed out, offline, or a passing fault. */
function failureLineOf(error: unknown): StartNoneLine {
  if (signInHasEnded(error) || (error instanceof ContractHttpError && error.status === 401)) return "SIGNED_OUT";
  if (error instanceof TypeError || (error instanceof ContractHttpError && error.code === "NETWORK_FAILURE") || browserOffline()) return "OFFLINE";
  return "PASSING";
}

/** The check's refusal as the contract client builds a 422 (`QuestionNotStartedSchema` details), so the refusal screen reads it. */
function refusalOf(body: Readonly<Record<string, unknown>>): ContractHttpError {
  const code = typeof body.error === "string" && body.error.trim().length > 0 ? body.error : null;
  const message = typeof body.message === "string" && body.message.trim().length > 0 ? body.message : null;
  const detail = code !== null && message !== null ? `${code}: ${message}` : code ?? message ?? "Contract request failed with 422";
  const parsed = QuestionNotStartedSchema.safeParse(body);
  return new ContractHttpError("UNPROCESSABLE", 422, detail, code, null, null, null, parsed.success
    ? Object.freeze({ kind: parsed.data.kind, screen: parsed.data.screen, emergencyNumber: parsed.data.emergency_number,
      ...(parsed.data.alternative === undefined ? {} : { alternative: parsed.data.alternative }) }) : null);
}

/** How wide before the menu lands: the room's default (Free at most 3). */
function pendingWidthOf(room: StartStepRoom | null, freePlan: boolean): number {
  const asked = room?.widths.default ?? START_STEP_LIMITS.freePathsMax;
  return freePlan ? Math.min(asked, START_STEP_LIMITS.freePathsMax) : asked;
}

/**
 * How wide the list lands, and what the bar shows until then: the width the person pressed while it was being read, when the room
 * still offers it; else the room's default. Free has one width, so a press never moves it.
 */
export function widthBeforeLanding(wanted: number | null, room: StartStepRoom | null, freePlan: boolean): number {
  if (wanted !== null && !freePlan && room !== null && room.widths.options.includes(wanted)) return wanted;
  return pendingWidthOf(room, freePlan);
}

/** The most paths the person's plan allows of the widths the site offers (Free 3). */
export function startPathsMax(widths: StartStepRoom["widths"], freePlan: boolean): number {
  const widest = Math.max(...widths.options);
  return freePlan ? Math.min(widest, START_STEP_LIMITS.freePathsMax) : widest;
}

/** The most paths the room allows now (Free 3); null without a room. */
function widestOf(room: StartStepRoom | null, freePlan: boolean): number | null {
  return room === null ? null : startPathsMax(room.widths, freePlan);
}

/** The width Start sends: the smallest one offered that holds the ticked paths (Free: at most 3). */
function sentWidthOf(plan: PathPlan, room: StartStepRoom | null, freePlan: boolean): number {
  const width = pathPlanWidthFor(plan.paths.length, room?.widths.options);
  return freePlan ? Math.min(width, START_STEP_LIMITS.freePathsMax) : width;
}

/** The keys of the linked paths Start would ask an AI to write, by the paths they are made of. */
function toWriteBy(plan: PathPlan): ReadonlyMap<string, string> {
  return new Map(pathPlanToWrite(plan).map((path) => [pathPlanMembersKey(path), path.key]));
}

/** A change's plan, with the AI's words this reading already has for paths the change has just linked: nothing is asked again. */
function withKnownWords(before: PathPlan, after: PathPlan, written: ReadonlyMap<string, Written>): PathPlan {
  const had = toWriteBy(before);
  let plan = after;
  for (const [members, key] of toWriteBy(after)) {
    const words = had.has(members) ? undefined : written.get(members);
    if (words !== undefined) plan = pathPlanReduce(plan, { type: "JOINED_WORDS_KNOWN", key, ...words }).plan;
  }
  return plan;
}

function narrowedToOf(plan: PathPlan | null, room: StartStepRoom | null, freePlan: boolean): number | null {
  const widest = widestOf(room, freePlan);
  return plan !== null && widest !== null && plan.paths.length > widest ? widest : null;
}

/**
 * Start (and "Just answer it", answer Q10) may be pressed: before the reading, with the list, or with none (except the quota
 * used up); never while offline, and never while the plan holds more paths than the room allows. Intent first (Task 7): never at
 * CHECKED either (Start waits for the paths; step 2's "Just answer it" asks for them itself, V4AskClient).
 */
function startReadyOf(phase: StartCardPhase, noneLine: StartNoneLine | null, online: boolean, narrowedTo: number | null): boolean {
  if (!online || narrowedTo !== null) return false;
  if (phase === "OFF" || phase === "IDLE" || phase === "READY") return true;
  return phase === "NONE" && noneLine !== "QUOTA";
}

/** Signed lists the menu does not hold (late lists, lists a CODE fallback left out, all of them before there is a menu), once each, at most the wire's limit. */
function lateListsOf(reading: Reading): readonly SignedStartList[] {
  const inMenu = new Set(reading.menu === null ? [] : startListNosOfMenu(reading.menu.menu));
  const seen = new Set<number>();
  const held: SignedStartList[] = [];
  for (const one of [...reading.lists, ...reading.late, ...reading.carried]) {
    if (inMenu.has(one.list.list_no) || seen.has(one.list.list_no)) continue;
    seen.add(one.list.list_no);
    held.push(one);
  }
  return held.slice(0, START_STEP_LIMITS.lateListsMax);
}

const NO_LISTS: readonly SignedStartList[] = Object.freeze([]);
/** What a post reads of the page's input: the site's language and the reading level. */
type Given = Pick<V4StartPathsInput, "siteLanguage" | "readingLevel">;

/**
 * Intent first (Task 8; final review A5): the ends of a lists call after which "Show me the paths" may ask again, under the same check
 * (still valid: checks have no lifetime, and a post again joins the server's kept reading): its own check could not run
 * (CHECK_UNAVAILABLE), or the stream broke (TRANSPORT: offline, a server restart, a closed connection; DRAINING: an upload; DEADLINE:
 * the server's or the page's own limit). A refusal, the quota and "nothing to offer" are not asked again.
 */
const LISTS_ASK_AGAIN: ReadonlySet<StartStepNoneReason> = new Set(["CHECK_UNAVAILABLE", "TRANSPORT", "DRAINING", "DEADLINE"]);

/** Final review A5: the page's one rule for "Show me the paths" after a lists call ended with no list (V4AskClient shows it by this). */
export function startListsAskAgain(phase: StartCardPhase, noneReason: StartStepNoneReason | null, listsAsked: boolean): boolean {
  return phase === "NONE" && listsAsked && noneReason !== null && LISTS_ASK_AGAIN.has(noneReason);
}

/**
 * Intent first: "Show me the paths" may ask the lists at CHECKED (Task 7; also after the lists' own refusal, Task 8), and again
 * after a lists call that ended with no list for a reason worth asking again (startListsAskAgain).
 */
function listsAskable(reading: Reading): boolean {
  return reading.phase === "CHECKED" || startListsAskAgain(reading.phase, reading.noneReason, reading.listsAsked);
}

/** The lists post for `listsFor` under the reading's check, with the check's own language choice (Task 7; Task 8 writes again with it). */
function listsRequestOf(run: Run, given: Given, checkedLine: string, checkRef: string, listsFor: V4StartListsFor): StartListsRequest {
  const choice = run.checkRequest?.question_language_choice;
  return {
    question_line: checkedLine, check: checkRef, site_language: given.siteLanguage, reading_level: run.level ?? given.readingLevel,
    ...(choice === undefined ? {} : { question_language_choice: choice }), box_line: listsFor.line, said: { answers: [...listsFor.answers] }
  };
}

/**
 * The check a lists call found stale is asked again as it was posted (a kept step 2 that kept the person's language choice: with that
 * choice, keptCheckOf); any other kept step 2 posted none, so its checked line alone. Task 7
 * review: null for a kept step 2 read under an accepted rewrite that kept no choice: a silent check could not carry the person's
 * choice, its new check would hold no original line, and Start (which sends the original) would be refused. That reading is read
 * again instead (Back, then Next), where the language choice is asked as it should be.
 */
function silentCheckOf(run: Run, given: Given, reading: Reading): StartCheckRequest | null {
  if (run.checkRequest !== null) return run.checkRequest;
  if (reading.originalLine !== null || reading.checkedLine === null) return null;
  return { question_line: reading.checkedLine, site_language: given.siteLanguage, reading_level: run.level ?? given.readingLevel };
}

/**
 * Intent first (Task 8 review): the existing line a write-again that brought nothing may show beside the old list, the one the
 * first lists call shows for the same reason: signed out, offline. The other lines say the debate will choose its own paths, or
 * (the quota, round 2) that Start works again once it resets, untrue while the old list stands and Start sends it: for them,
 * nothing (the "write again" line stays to press).
 */
function againLineOf(line: StartNoneLine | null): StartNoneLine | null {
  return line === "SIGNED_OUT" || line === "OFFLINE" ? line : null;
}

/** The check a kept step 2 was read under, as it was posted, when the copy holds the person's language choice; null: none known. */
function keptCheckOf(kept: V4StartKept, given: Given, level: ReadingLevel | null): StartCheckRequest | null {
  if (kept.choice === undefined) return null;
  const original = kept.check.original_question_line;
  return { question_line: kept.readLine, site_language: given.siteLanguage, reading_level: level ?? given.readingLevel,
    question_language_choice: { ...kept.choice, ...(original === undefined ? {} : { original_question_line: original }) } };
}

/** A failure that is the question check's refusal (a 422 the refusal screen reads), else null. */
function refusalIn(error: unknown): ContractHttpError | null {
  return error instanceof ContractHttpError && error.status === 422 && error.questionNotStarted !== null ? error : null;
}

export function useStartPaths(input: V4StartPathsInput): V4StartCardState {
  const { active, questionLine, room, freePlan } = input;
  const latest = useRef(input);
  latest.current = input;
  const roomRead = room !== null;
  const noStartStep = input.noStartStep === true;
  const listsOn = room !== null && room.lists === "ON";

  const [reading, setReading] = useState<Reading | null>(null);
  const readingRef = useRef<Reading | null>(null);
  const runRef = useRef<Run | null>(null);
  /** Woken after every change, for a hand-over waiting on a path still being written. */
  const waiters = useRef(new Set<() => void>());
  const [online, setOnline] = useState(() => !browserOffline());
  const onlineRef = useRef(online);

  const commit = useCallback((run: Run, change: (reading: Reading) => Reading): void => {
    const current = readingRef.current;
    if (current === null || runRef.current !== run) return;
    const next = change(current);
    if (next === current) return;
    readingRef.current = next;
    setReading(next);
    for (const wake of [...waiters.current]) wake();
  }, []);

  const stopTimers = useCallback((run: Run): void => {
    for (const timer of [run.giveUp, run.merge, run.landed, run.againGiveUp, run.againMerge, ...run.waits]) if (timer !== null) clearTimeout(timer);
    run.giveUp = null;
    run.merge = null;
    run.landed = null;
    run.againGiveUp = null;
    run.againMerge = null;
    run.waits.clear();
  }, []);

  const clearGiveUp = useCallback((run: Run): void => {
    if (run.giveUp !== null) clearTimeout(run.giveUp);
    run.giveUp = null;
  }, []);

  /**
   * Final review A5: a stopped run (its controller aborted by the page's give-up) handed on to a fresh one for the same reading: its
   * timers go, the check it posted and the AI's combined words come along. Only for a reading with no menu (NONE).
   */
  const renewRun = useCallback((old: Run): Run => {
    stopTimers(old);
    const run = freshRun();
    run.checkRequest = old.checkRequest;
    run.level = old.level;
    for (const [members, words] of old.written) run.written.set(members, words);
    runRef.current = run;
    return run;
  }, [stopTimers]);

  /** Nothing to hear for a page that came back: step 2 as it was kept, with whatever has come meanwhile (saved with it). */
  const showKept = useCallback((run: Run): void => {
    const kept = run.joining;
    if (kept === null) return;
    clearGiveUp(run);
    if (run.merge !== null) clearTimeout(run.merge);
    run.merge = null;
    commit(run, (current) => ({ ...keptReading(kept, current.line, current.level, current.written, false), lists: current.lists, late: current.late,
      carried: kept.lateLists, language: current.language, seats: current.seats }));
  }, [clearGiveUp, commit]);

  /** The list is missing: one reason, one line. A missing list never waits for anything more. */
  const endNone = useCallback((run: Run, reason: StartStepNoneReason, line: StartNoneLine): void => {
    clearGiveUp(run);
    if (run.merge !== null) clearTimeout(run.merge);
    run.merge = null;
    commit(run, (current) => ({ ...current, phase: "NONE", merging: false, noneReason: reason, noneLine: line }));
  }, [clearGiveUp, commit]);

  /** Intent first (Task 8): the write-again's waits go and it is let go (a stream whose menu replaced the old one runs on). */
  const dropAgain = useCallback((run: Run): void => {
    for (const timer of [run.againGiveUp, run.againMerge]) if (timer !== null) clearTimeout(timer);
    run.againGiveUp = null;
    run.againMerge = null;
    if (run.again !== null && !run.again.swapped) run.again.call.abort();
    run.again = null;
  }, []);

  const endStale = useCallback((run: Run): void => {
    clearGiveUp(run);
    dropAgain(run);
    commit(run, (current) => current.phase === "STALE" ? current : { ...current, phase: "STALE", merging: false, again: null });
  }, [clearGiveUp, commit, dropAgain]);

  /** A call that failed: STALE on a 409 START_PATHS_STALE, the check's 422 refusal, else the missing-list line it means. */
  const endFailed = useCallback((run: Run, error: unknown): void => {
    if (isStale(error)) {
      endStale(run);
      return;
    }
    if (error instanceof ContractHttpError && error.status === 422 && error.questionNotStarted !== null) {
      clearGiveUp(run);
      commit(run, (current) => ({ ...current, phase: "REFUSED", merging: false, refusal: error }));
      return;
    }
    endNone(run, "TRANSPORT", failureLineOf(error));
  }, [clearGiveUp, commit, endNone, endStale]);

  /** A late merge's menu of this reading (the same menu id, a later revision): its new paths into more, marked new (Task 66). */
  const applyLate = useCallback((run: Run, menu: SignedStartMenu): boolean => {
    const current = readingRef.current;
    if (current === null || runRef.current !== run || current.menu === null || current.plan === null
      || menu.menu.menu_id !== current.menu.menu.menu_id || menu.menu.revision <= current.menu.menu.revision) return false;
    let plan: PathPlan;
    try {
      plan = pathPlanWithRevision(current.plan, menu.menu);
    } catch {
      return false;
    }
    commit(run, (now) => ({ ...now, menu, plan }));
    return true;
  }, [commit]);

  /**
   * The next late merge (choose-f4), one at a time, at READY only, never after revision 9: every held list the menu does not
   * hold (late lists, and lists a CODE fallback left out), with the menu so far, when one of them was not asked about yet, and
   * the answers the lists were asked for (Task 7).
   * NONE, a failure or the page's late-merge wait asks once more with the same lists, then the menu stays and those lists go
   * with Start until a later list brings them into the next late merge. A 409 START_PATHS_STALE makes the card STALE.
   */
  const mergeLate = useCallback((run: Run): void => {
    const current = readingRef.current;
    if (current === null || runRef.current !== run || run.lateBusy || run.joining !== null || current.phase !== "READY" || current.menu === null
      || current.checkRef === null || current.checkedLine === null || current.menu.menu.revision >= START_STEP_LIMITS.menuRevisionsMax) return;
    const lists = lateListsOf(current);
    if (lists.every((one) => run.lateAsked.has(one.list.list_no))) return;
    const answers = current.listsFor?.answers;
    const request: StartMergeRequest = {
      question_line: current.checkedLine, check_ref: current.checkRef, reading_level: run.level ?? latest.current.readingLevel, lists: [...lists],
      ...(answers === undefined || answers.length === 0 ? {} : { clarify: { answers: [...answers] } }),
      prior_menu: current.menu
    };
    run.lateBusy = true;
    // Intent first (Task 8): a menu written again since lets this merge go (it was for the menu before).
    const menus = run.menus;
    const ask = (tries: number): void => {
      const call = callOf(run);
      let done = false;
      const settle = (answer: StartMergeResponse | null): void => {
        if (done) return;
        done = true;
        clearWait(run, wait);
        if (runRef.current !== run || run.menus !== menus) return;
        const merged = answer !== null && answer.source !== "NONE" && applyLate(run, answer.menu);
        if (!merged && tries < 2 && readingRef.current?.phase === "READY") {
          ask(tries + 1);
          return;
        }
        for (const one of lists) run.lateAsked.add(one.list.list_no);
        run.lateBusy = false;
        mergeLate(run);
      };
      const wait = waitOn(run, START_PAGE_WAITS.lateMergeMs, () => {
        call.abort();
        settle(null);
      });
      contractClient.startPathMerge(request, call.signal).then(settle, (error: unknown) => {
        if (done || runRef.current !== run) return;
        if (run.menus !== menus) {
          settle(null);
          return;
        }
        if (isStale(error)) {
          done = true;
          clearWait(run, wait);
          run.lateBusy = false;
          endStale(run);
          return;
        }
        settle(null);
      });
    };
    ask(1);
  }, [applyLate, endStale]);

  /** The menu landed: the plan at How wide (what the person pressed while it was read, else the room's default; Free 3), "Your paths are ready ↓" for a few seconds. */
  const land = useCallback((run: Run, menu: SignedStartMenu): void => {
    let plan: PathPlan;
    try {
      const width = widthBeforeLanding(readingRef.current?.wantedWidth ?? null, latest.current.room, latest.current.freePlan);
      plan = pathPlanFromMenu(menu.menu, width, latest.current.freePlan);
    } catch {
      endNone(run, "UNREADABLE", "PASSING");
      return;
    }
    clearGiveUp(run);
    if (run.merge !== null) clearTimeout(run.merge);
    run.merge = null;
    if (readingRef.current?.phase !== "MERGING" || runRef.current !== run) return;
    commit(run, (current) => ({ ...current, phase: "READY", merging: false, menu, plan, wantedWidth: null,
      landedKeys: [...plan.paths, ...plan.more].map((path) => path.key), justLanded: true }));
    run.landed = setTimeout(() => {
      run.landed = null;
      commit(run, (current) => ({ ...current, justLanded: false }));
    }, START_PAGE_WAITS.readyNoteMs);
    // Task 71: lists that came while the first merge ran, or that a CODE fallback left out, merge in now.
    mergeLate(run);
  }, [clearGiveUp, commit, endNone, mergeLate]);

  /**
   * The one merge, at the cut: the lists in by then and (intent first, Task 7) the answers they were asked for, frozen at "Show me
   * the paths" (never `matters`).
   */
  const merge = useCallback((run: Run, lists: readonly SignedStartList[]): void => {
    const current = readingRef.current;
    if (current === null || current.checkRef === null || current.checkedLine === null) {
      endNone(run, "UNREADABLE", "PASSING");
      return;
    }
    const answers = current.listsFor?.answers;
    const request: StartMergeRequest = {
      question_line: current.checkedLine, check_ref: current.checkRef, reading_level: run.level ?? latest.current.readingLevel, lists: [...lists],
      ...(answers === undefined || answers.length === 0 ? {} : { clarify: { answers: [...answers] } }), ...(run.joining === null ? {} : { join_only: true })
    };
    const arm = (): void => {
      run.merge = setTimeout(() => {
        run.merge = null;
        if (readingRef.current?.phase !== "MERGING" || runRef.current !== run) return;
        run.controller.abort();
        endNone(run, "DEADLINE", "TOO_SLOW");
      }, START_PAGE_WAITS.mergeMs);
    };
    arm();
    const send = (): Promise<StartMergeResponse> => contractClient.startPathMerge(request, run.controller.signal);
    (run.joining !== null ? send() : sentByPress(send, { again: arm, stop: () => {
      clearGiveUp(run);
      if (run.merge !== null) clearTimeout(run.merge);
      run.merge = null;
    } })).then((answer) => {
      if (run.controller.signal.aborted || runRef.current !== run || readingRef.current?.phase !== "MERGING") return;
      if (answer.source !== "NONE") land(run, answer.menu);
      else if (run.joining !== null) showKept(run);
      else endNone(run, answer.reason, noneLineOf(answer.reason));
    }, (error: unknown) => {
      if (run.controller.signal.aborted || isAbort(error) || runRef.current !== run || readingRef.current?.phase !== "MERGING") return;
      if (run.joining !== null) showKept(run);
      else endFailed(run, error);
    });
  }, [clearGiveUp, endFailed, endNone, land, showKept]);

  /** The stream ended (its `end`, or the connection closed): with no cut, no list came; a running merge decides by itself. */
  const settleEnd = useCallback((run: Run, reason: StartStepNoneReason): void => {
    const current = readingRef.current;
    if (current === null || runRef.current !== run || !WAITING.has(current.phase) || current.merging) return;
    if (run.joining !== null) showKept(run);
    else endNone(run, reason, noneLineOf(reason));
  }, [endNone, showKept]);

  /**
   * The lists stream's events (Task 7: its `check` echoes the posted check, with this call's seats). The language is settled at the
   * check (Next), so the lists stream sends no language offer and never ends LANGUAGE_CHOICE (final review A7: those branches went).
   */
  const onEvent = useCallback((run: Run, postNo: number, event: StartListsEvent): void => {
    if (run.controller.signal.aborted || runRef.current !== run || run.posts !== postNo) return;
    if (event.event === "check") {
      // Another check than the kept reading's: the server read the words anew, and the lists kept with the old one go with it.
      commit(run, (current) => ({ ...current, checkRef: event.data.check_ref, progress: { answered: 0, of: event.data.seats },
        carried: event.data.check_ref === current.checkRef ? current.carried : NO_LISTS, language: event.data.language, seats: event.data.seats }));
    } else if (event.event === "refused") {
      // Intent first (Task 8): the lists' own check refused the question with its answers (the words passed at Next): back to
      // CHECKED with the refusal, everything on the page kept; "Show me the paths" asks again.
      clearGiveUp(run);
      commit(run, (current) => WAITING.has(current.phase) && !current.merging ? { ...current, phase: "CHECKED", refusal: refusalOf(event.data.body),
        listsAsked: false, listsFor: null, lists: [], late: [], carried: NO_LISTS, progress: null } : current);
    } else if (event.event === "progress") {
      commit(run, (current) => ({ ...current, progress: { answered: event.data.answered, of: event.data.of } }));
    } else if (event.event === "list") {
      commit(run, (current) => ({ ...current, lists: [...current.lists, event.data.list] }));
      mergeLate(run);
    } else if (event.event === "late_list") {
      // Kept until merged; it waits while there is no menu yet or a late merge runs (Task 71).
      commit(run, (current) => ({ ...current, late: [...current.late, event.data.list] }));
      mergeLate(run);
    } else if (event.event === "cut") {
      const current = readingRef.current;
      if (current === null || current.phase !== "READING" || current.merging || current.lists.length === 0) return;
      commit(run, (now) => ({ ...now, phase: "MERGING", merging: true }));
      merge(run, current.lists);
    } else if (event.event === "none") {
      const current = readingRef.current;
      if (current === null || !WAITING.has(current.phase) || current.merging) return;
      // Before the check: there was no reading to hear. After it: how that reading ended.
      if (run.joining !== null && current.seats === null) showKept(run);
      else endNone(run, event.data.reason, noneLineOf(event.data.reason));
    } else if (event.event === "end") {
      if (event.data.reason === "REFUSED") return;
      settleEnd(run, event.data.reason === "DRAINING" ? "DRAINING" : "NO_LISTS");
    }
  }, [clearGiveUp, commit, endNone, merge, mergeLate, settleEnd, showKept]);

  /** A post's give-up: after the stream's whole life (the 215-second line) the reading ends TOO_SLOW. */
  const armGiveUp = useCallback((run: Run): void => {
    clearGiveUp(run);
    run.giveUp = setTimeout(() => {
      run.giveUp = null;
      const current = readingRef.current;
      if (current === null || runRef.current !== run || !WAITING.has(current.phase)) return;
      run.controller.abort();
      endNone(run, "DEADLINE", "TOO_SLOW");
    }, START_PAGE_WAITS.giveUpMs);
  }, [clearGiveUp, endNone]);
  /** One post's number, its give-up running. */
  const armPost = useCallback((run: Run): number => {
    armGiveUp(run);
    run.posts += 1;
    return run.posts;
  }, [armGiveUp]);

  /**
   * Intent first (Task 7): one check post, at Next or after the language choice. Its signed check makes the reading CHECKED (no
   * list is asked: "Show me the paths" asks them); the language offer, the refusal or none end it as the lists stream's did. With
   * `then` (a lists call found the check stale), the new check is taken in silently and `then` posts the lists again; an offer
   * then (the choice already made) leaves the reading to be read again (STALE). Intent first (Task 8): with `failed` (the check asked
   * again for a write-again, the old menu standing), a refusal, none, a failure or a stream that ends with no check go to `failed`
   * (with the refusal, or null) and leave the reading as it is.
   */
  const postCheck = useCallback((run: Run, request: StartCheckRequest, then?: (check: CheckSigned) => void,
    failed?: (refusal: ContractHttpError | null, line: StartNoneLine | null) => void, wait?: PressWait): void => {
    const postNo = armPost(run);
    if (then === undefined) run.checkRequest = request;
    let checked = false;
    const fail = (refusal: ContractHttpError | null, line: StartNoneLine | null): void => {
      if (checked) return;
      checked = true;
      clearGiveUp(run);
      failed?.(refusal, line);
    };
    const onCheck = (event: StartCheckEvent): void => {
      if (run.controller.signal.aborted || runRef.current !== run || run.posts !== postNo) return;
      // Task 8 review: for a write-again, a language offer (the choice was made at Next) ends only the write-again too.
      if (failed !== undefined && event.event !== "check") {
        if (event.event === "refused") fail(refusalOf(event.data.body), null);
        else if (event.event === "none") fail(null, noneLineOf(event.data.reason));
        else if (event.event === "language_offer" || (event.event === "end" && event.data.reason !== "LANGUAGE_CHOICE" && event.data.reason !== "REFUSED")) fail(null, null);
        return;
      }
      if (event.event === "check") {
        clearGiveUp(run);
        checked = true;
        if (then !== undefined) {
          // Task 8 review, round 2: a write-again's check (`failed`) is its own until its menu lands; the first press's goes in now.
          if (failed === undefined) {
            commit(run, (current) => ({ ...current, checkRef: event.data.check_ref, language: event.data.language, seats: event.data.seats }));
          }
          then(event.data);
          return;
        }
        commit(run, (current) => current.phase !== "CHECKING" ? current : { ...current, phase: "CHECKED", checkRef: event.data.check_ref,
          checkedLine: request.question_line, originalLine: request.question_language_choice?.original_question_line ?? null,
          language: event.data.language, seats: event.data.seats });
      } else if (event.event === "language_offer") {
        if (then !== undefined) {
          endStale(run);
          return;
        }
        // The choice is made (chooseLanguage, or "Use my words instead"): the offer does not come back.
        if (readingRef.current?.choiceMade === true) return;
        clearGiveUp(run);
        commit(run, (current) => WAITING.has(current.phase) ? { ...current, phase: "LANGUAGE_CHOICE", languageOffer: event.data.offer } : current);
      } else if (event.event === "refused") {
        clearGiveUp(run);
        commit(run, (current) => WAITING.has(current.phase) ? { ...current, phase: "REFUSED", refusal: refusalOf(event.data.body) } : current);
      } else if (event.event === "none") {
        const current = readingRef.current;
        if (current === null || !WAITING.has(current.phase) || current.merging) return;
        // At Next the question itself was not checked, and Start asks the same check: the AIs are busy, and the line may not promise that
        // Start works. Once the paths were asked for, that check has passed, and the line is that of any passing fault.
        endNone(run, event.data.reason, event.data.reason === "CHECK_UNAVAILABLE" && !current.listsAsked ? "BUSY" : noneLineOf(event.data.reason));
      } else if (event.event === "end") {
        if (event.data.reason === "LANGUAGE_CHOICE" || event.data.reason === "REFUSED") return;
        settleEnd(run, event.data.reason === "DRAINING" ? "DRAINING" : "NO_LISTS");
      }
    };
    sentByPress(() => contractClient.startPathCheck(saying(request, latest.current.beforeStartId), onCheck, run.controller.signal), {
      stop: () => { clearGiveUp(run); wait?.stop(); }, again: () => { armGiveUp(run); wait?.again(); }
    }).then(() => {
      if (run.controller.signal.aborted || run.posts !== postNo) return;
      if (failed !== undefined) fail(null, null);
      else settleEnd(run, "TRANSPORT");
    }, (error: unknown) => {
      const current = readingRef.current;
      if (run.controller.signal.aborted || isAbort(error) || current === null || runRef.current !== run || run.posts !== postNo) return;
      if (failed !== undefined) {
        // Task 8 review: a write-again's failure, a stale one too, ends only the write-again; the old list and Start stay.
        fail(refusalIn(error), isStale(error) ? null : failureLineOf(error));
        return;
      }
      if (!WAITING.has(current.phase) || current.merging) return;
      endFailed(run, error);
    });
  }, [armGiveUp, armPost, clearGiveUp, commit, endFailed, endNone, endStale, settleEnd]);

  /**
   * One lists post (Task 7: "Show me the paths"): the line read at Next, its check, and the box material frozen at the press. A
   * 409 START_PATHS_STALE (the check signed under another plan, or naming no try) asks the check again silently and posts once more (`again`); nothing
   * else is asked again by itself. A page that came back and only listens (`joining`) says so (`join_only`), and with nothing to hear it
   * shows step 2 as it was kept.
   */
  const postLists = useCallback((run: Run, again: boolean): void => {
    const current = readingRef.current;
    if (current === null || runRef.current !== run || current.checkRef === null || current.checkedLine === null || current.listsFor === null) {
      endNone(run, "UNREADABLE", "PASSING");
      return;
    }
    const postNo = armPost(run);
    const request: StartListsRequest = { ...listsRequestOf(run, latest.current, current.checkedLine, current.checkRef, current.listsFor),
      ...(run.joining === null ? {} : { join_only: true as const }) };
    const send = (): Promise<void> => contractClient.startPathLists(request, (event) => { onEvent(run, postNo, event); }, run.controller.signal);
    (run.joining !== null ? send() : sentByPress(send, { stop: () => { clearGiveUp(run); }, again: () => { armGiveUp(run); } })).then(() => {
      if (!run.controller.signal.aborted && run.posts === postNo) settleEnd(run, "TRANSPORT");
    }, (error: unknown) => {
      const now = readingRef.current;
      if (run.controller.signal.aborted || isAbort(error) || now === null || runRef.current !== run || run.posts !== postNo) return;
      if (!WAITING.has(now.phase) || now.merging) return;
      if (run.joining !== null) {
        showKept(run);
        return;
      }
      if (!again && isStale(error) && now.checkedLine !== null) {
        const asked = silentCheckOf(run, latest.current, now);
        if (asked === null) endStale(run);
        else postCheck(run, asked, () => { postLists(run, true); });
        return;
      }
      endFailed(run, error);
    });
  }, [armGiveUp, armPost, clearGiveUp, endFailed, endNone, endStale, onEvent, postCheck, settleEnd, showKept]);

  /**
   * Intent first (Task 8): the end of a write-again that brought no new menu: the old menu stays, and the lists call's refusal (if
   * any) is the card's to say. Nothing when that write-again is over already.
   */
  const endAgain = useCallback((run: Run, no: number, refusal: ContractHttpError | null, line: StartNoneLine | null = null): void => {
    if (run.again?.no !== no || run.again.swapped) return;
    dropAgain(run);
    const againLine = refusal === null ? againLineOf(line) : null;
    commit(run, (now) => now.again?.no !== no ? now : { ...now, again: null, againLine, againNothing: refusal === null && againLine === null, ...(refusal === null ? {} : { refusal }) });
  }, [commit, dropAgain]);

  /** A write-again's own limit: the lists' whole life; it stands still while the page asks for a sign-in (sentByPress). */
  const againWait = useCallback((run: Run, no: number): PressWait => {
    const stop = (): void => {
      if (run.againGiveUp !== null) clearTimeout(run.againGiveUp);
      run.againGiveUp = null;
    };
    return { stop, again: () => {
      stop();
      run.againGiveUp = setTimeout(() => {
        run.againGiveUp = null;
        endAgain(run, no, null);
      }, START_PAGE_WAITS.giveUpMs);
    } };
  }, [endAgain]);

  /**
   * Intent first (Task 8): the menu written again replaces the old one, with its lists, late lists and material, at the width the
   * person has; the old menu's combines and their words go (they name its paths; not those of the person's own paths alone), its
   * stream says nothing more, and its late merges are let go. Then the new reading's own late merges.
   */
  const swapAgain = useCallback((run: Run, no: number, menu: SignedStartMenu): void => {
    const current = readingRef.current;
    const again = current?.again ?? null;
    if (current === null || again === null || again.no !== no || runRef.current !== run || run.again?.no !== no) return;
    let plan: PathPlan;
    let carried: PathPlanCarried;
    try {
      const { room, freePlan: free } = latest.current;
      const fresh = pathPlanFromMenu(menu.menu, widthBeforeLanding(current.plan?.width ?? null, room, free), free);
      // Task 8 review: the paths the person typed come with the new list (pathPlanWithOwnFrom), within the plan's limits.
      carried = current.plan === null ? { plan: fresh, leftOut: 0 } : pathPlanWithOwnFrom(fresh, current.plan);
      plan = carried.plan;
    } catch {
      endAgain(run, no, null);
      return;
    }
    for (const timer of [run.againGiveUp, run.againMerge]) if (timer !== null) clearTimeout(timer);
    run.againGiveUp = null;
    run.againMerge = null;
    run.again.swapped = true;
    run.posts += 1;
    run.menus += 1;
    run.lateBusy = false;
    run.lateAsked.clear();
    // An AI's words for the person's own paths stay good, here or on their way; those for the old menu's paths go with it.
    for (const [key, { members, call }] of [...run.combining]) {
      if (isOwnMembersKey(members)) continue;
      call.abort();
      run.combining.delete(key);
    }
    for (const members of [...run.written.keys()]) if (!isOwnMembersKey(members)) run.written.delete(members);
    if (run.landed !== null) clearTimeout(run.landed);
    const check = again.check;
    commit(run, (now) => ({ ...now, menu, plan, lists: again.lists, late: again.late, carried: NO_LISTS, listsFor: again.listsFor, again: null, refusal: null, againLine: null, againNothing: false,
      ownLeftOut: carried.leftOut, ownTwice: carried.ownTwice === true,
      ...(check === null ? {} : { checkRef: check.check_ref, language: check.language, seats: check.seats }),
      wantedWidth: null, landedKeys: [...plan.paths, ...plan.more].map((path) => path.key), justLanded: true,
      written: writtenOf(run.written), asking: [...run.combining.values()].map((one) => one.members) }));
    run.landed = setTimeout(() => {
      run.landed = null;
      commit(run, (now) => ({ ...now, justLanded: false }));
    }, START_PAGE_WAITS.readyNoteMs);
    mergeLate(run);
  }, [commit, endAgain, mergeLate]);

  /** Intent first (Task 8): the new menu landed; it waits while a Start is pressed (holdMenu), else it replaces the old one now. */
  const landAgain = useCallback((run: Run, no: number, menu: SignedStartMenu): void => {
    if (run.againMerge !== null) clearTimeout(run.againMerge);
    run.againMerge = null;
    if (latest.current.holdMenu === true) {
      if (run.againGiveUp !== null) clearTimeout(run.againGiveUp);
      run.againGiveUp = null;
      commit(run, (now) => now.again?.no !== no ? now : { ...now, again: { ...now.again, merging: false, landed: menu } });
      return;
    }
    swapAgain(run, no, menu);
  }, [commit, swapAgain]);

  /** Intent first (Task 8): the write-again's merge, at its cut: its lists and its answers, no menu before (a new menu). */
  const mergeAgain = useCallback((run: Run, no: number, lists: readonly SignedStartList[]): void => {
    const current = readingRef.current;
    const again = current?.again ?? null;
    const checkRef = again?.check?.check_ref ?? current?.checkRef ?? null;
    if (current === null || again === null || checkRef === null || current.checkedLine === null) {
      endAgain(run, no, null);
      return;
    }
    const { answers } = again.listsFor;
    const request: StartMergeRequest = {
      question_line: current.checkedLine, check_ref: checkRef, reading_level: run.level ?? latest.current.readingLevel, lists: [...lists],
      ...(answers.length === 0 ? {} : { clarify: { answers: [...answers] } })
    };
    const call = callOf(run);
    const wait = againWait(run, no);
    const arm = (): void => {
      run.againMerge = setTimeout(() => {
        run.againMerge = null;
        call.abort();
        endAgain(run, no, null);
      }, START_PAGE_WAITS.mergeMs);
    };
    arm();
    sentByPress(() => contractClient.startPathMerge(request, call.signal), { again: arm, stop: () => {
      wait.stop();
      if (run.againMerge !== null) clearTimeout(run.againMerge);
      run.againMerge = null;
    } }).then((answer) => {
      if (run.again?.no !== no || run.again.swapped || runRef.current !== run) return;
      if (answer.source === "NONE") endAgain(run, no, null);
      else landAgain(run, no, answer.menu);
    }, (error: unknown) => {
      if (run.again?.no !== no || run.again.swapped || runRef.current !== run || isAbort(error)) return;
      // Task 8 review: a stale merge ends only the write-again (the old menu and its check still go at Start).
      endAgain(run, no, null, isStale(error) ? null : failureLineOf(error));
    });
  }, [againWait, endAgain, landAgain]);

  /** Intent first (Task 8): the write-again stream's events; once its menu replaced the old one, its lists are the reading's late lists. */
  const onAgainEvent = useCallback((run: Run, no: number, event: StartListsEvent): void => {
    if (run.controller.signal.aborted || runRef.current !== run || run.again?.no !== no) return;
    if (run.again.swapped) {
      if (event.event === "list" || event.event === "late_list") {
        commit(run, (now) => ({ ...now, late: [...now.late, event.data.list] }));
        mergeLate(run);
      }
      return;
    }
    const again = readingRef.current?.again ?? null;
    if (again === null || again.no !== no) return;
    if (event.event === "list") {
      commit(run, (now) => now.again?.no !== no ? now : { ...now, again: { ...now.again, lists: [...now.again.lists, event.data.list] } });
    } else if (event.event === "late_list") {
      commit(run, (now) => now.again?.no !== no ? now : { ...now, again: { ...now.again, late: [...now.again.late, event.data.list] } });
    } else if (event.event === "cut") {
      if (again.merging || again.landed !== null || again.lists.length === 0) return;
      commit(run, (now) => now.again?.no !== no ? now : { ...now, again: { ...now.again, merging: true } });
      mergeAgain(run, no, again.lists);
    } else if (event.event === "refused") {
      if (!again.merging) endAgain(run, no, refusalOf(event.data.body));
    } else if (event.event === "none") {
      if (!again.merging && again.landed === null) endAgain(run, no, null, noneLineOf(event.data.reason));
    } else if (event.event === "end") {
      if (event.data.reason === "REFUSED") return;
      if (!again.merging && again.landed === null) endAgain(run, no, null);
    }
  }, [commit, endAgain, mergeAgain, mergeLate]);

  /**
   * Intent first (Task 8): one write-again lists post, with its material, the reading's check and (as the first press) the check's
   * language choice. A 409 START_PATHS_STALE asks the check again silently once (the first press's rule, with its rewrite guard),
   * then posts once more. Task 8 review: a second one, or one with no silent check to ask, ends only the write-again: the old menu
   * and Start stay, and the line can be pressed again.
   */
  const postAgain = useCallback((run: Run, no: number, retried: boolean): void => {
    const current = readingRef.current;
    const again = current?.again ?? null;
    const checkRef = again?.check?.check_ref ?? current?.checkRef ?? null;
    if (current === null || again === null || again.no !== no || run.again?.no !== no || checkRef === null || current.checkedLine === null) return;
    const call = callOf(run);
    run.again.call = call;
    const request = listsRequestOf(run, latest.current, current.checkedLine, checkRef, again.listsFor);
    const merging = (): boolean => readingRef.current?.again?.no === no && (readingRef.current.again.merging || readingRef.current.again.landed !== null);
    sentByPress(() => contractClient.startPathLists(request, (event) => { onAgainEvent(run, no, event); }, call.signal), againWait(run, no)).then(() => {
      if (!merging()) endAgain(run, no, null);
    }, (error: unknown) => {
      if (run.again?.no !== no || run.again.swapped || runRef.current !== run || isAbort(error) || merging()) return;
      const now = readingRef.current;
      if (!retried && isStale(error) && now !== null) {
        const asked = silentCheckOf(run, latest.current, now);
        if (asked === null) endAgain(run, no, null);
        else {
          postCheck(run, asked, (check) => {
            commit(run, (now) => now.again?.no !== no ? now : { ...now, again: { ...now.again, check } });
            postAgain(run, no, true);
          }, (refusal, line) => { endAgain(run, no, refusal, line); }, againWait(run, no));
        }
        return;
      }
      const refusal = refusalIn(error);
      endAgain(run, no, refusal, refusal !== null || isStale(error) ? null : failureLineOf(error));
    });
  }, [againWait, endAgain, onAgainEvent, postCheck]);

  /** A new reading of `line`; with `choice` ("Use my words instead"), the language choice goes with its one check post. */
  const begin = useCallback((line: string, choice?: QuestionLanguageChoice): void => {
    const run = freshRun();
    runRef.current = run;
    const fresh: Reading = { ...freshReading(line, choice !== undefined, latest.current.readingLevel),
      choice: choice === undefined ? undefined : { check_ref: choice.check_ref, choice: choice.choice } };
    readingRef.current = fresh;
    setReading(fresh);
    if (browserOffline()) {
      endNone(run, "TRANSPORT", "OFFLINE");
      return;
    }
    postCheck(run, { question_line: line, site_language: latest.current.siteLanguage, reading_level: latest.current.readingLevel,
      ...(choice === undefined ? {} : { question_language_choice: choice }) });
  }, [endNone, postCheck]);

  /**
   * Intent first (Task 7, "Show me the paths"): at CHECKED only, the lists are asked with the box as it is now, frozen into
   * `listsFor` (a later change of the box resets nothing); the AIs' dots start from the check's seats.
   */
  const requestLists = useCallback((): void => {
    const held = runRef.current;
    const current = readingRef.current;
    if (held === null || current === null || !listsAskable(current) || current.line !== latest.current.questionLine) return;
    // Final review A5: the page's own give-up (or its merge wait) stopped this reading's calls; asked again, the reading goes on under
    // a run of its own with the same check (no menu stood, so nothing else of the stopped run is needed).
    const run = held.controller.signal.aborted ? renewRun(held) : held;
    const listsFor = materialOf(latest.current.box, current);
    // Final review A5 (completion): pressed while offline, nothing is posted, but the press counts as asked (as a stream the network
    // broke does), so the offline line shows and, back online, "Show me the paths" is there again to post with the same check.
    // The person asks now, so this page listens no longer; the lists a kept reading came with stay only for the same words and answers.
    run.joining = null;
    commit(run, (now) => now.listsFor !== null && sameMaterial(listsFor, now.listsFor) ? now : { ...now, carried: NO_LISTS });
    if (browserOffline()) {
      commit(run, (now) => ({ ...now, listsAsked: true, listsFor }));
      endNone(run, "TRANSPORT", "OFFLINE");
      return;
    }
    commit(run, (now) => ({ ...now, phase: "READING", listsAsked: true, listsFor, refusal: null, noneReason: null, noneLine: null,
      lists: [], late: [], progress: now.seats === null ? null : { answered: 0, of: now.seats } }));
    postLists(run, false);
  }, [commit, endNone, postLists, renewRun]);

  /**
   * Intent first (Task 8, "Write the paths again for your new answers"): at READY, with the box or the answers changed since the
   * list was written and no write-again running, the lists are asked again with the material as it stands (frozen for this
   * write-again), under the reading's check; the old menu stays until the new one lands. Its wait is the lists' whole life.
   */
  const writeAgain = useCallback((): void => {
    const run = runRef.current;
    const current = readingRef.current;
    if (run === null || current === null || current.phase !== "READY" || current.again !== null || current.listsFor === null
      || current.checkRef === null || current.checkedLine === null || current.line !== latest.current.questionLine) return;
    const listsFor = materialOf(latest.current.box, current);
    if (sameMaterial(listsFor, current.listsFor)) return;
    // Task 8 review: offline, nothing is posted and the offline line says so (the old list and the line stay).
    if (browserOffline()) {
      commit(run, (now) => now.againLine === "OFFLINE" ? now : { ...now, againLine: "OFFLINE", againNothing: false });
      return;
    }
    run.joining = null;
    run.againNo += 1;
    const no = run.againNo;
    run.again = { no, call: callOf(run), swapped: false };
    commit(run, (now) => ({ ...now, refusal: null, againLine: null, againNothing: false, again: { no, listsFor, lists: [], late: [], merging: false, landed: null, check: null } }));
    againWait(run, no).again();
    postAgain(run, no, false);
  }, [againWait, commit, postAgain]);

  /**
   * A kept reading goes on: the same lists post as before ("Show me the paths" was pressed), with the words and the answers it was asked
   * for, whose events come again from their first; only listening unless Next was pressed. No question is checked here, and none is asked.
   */
  const goOn = useCallback((run: Run, { how, kept }: Readonly<{ how: "JOIN" | "ASK"; kept: V4StartKept }>): void => {
    run.goOn = null;
    if (browserOffline()) {
      endNone(run, "TRANSPORT", "OFFLINE");
      return;
    }
    if (how === "JOIN") run.joining = kept;
    postLists(run, false);
  }, [endNone, postLists]);

  const stop = useCallback((): void => {
    const run = runRef.current;
    runRef.current = null;
    readingRef.current = null;
    if (run === null) return;
    stopTimers(run);
    run.controller.abort();
  }, [stopTimers]);

  // Intent first (Task 8): a menu written again that landed while a Start was pressed replaces the old one once the press is over.
  // Task 8 review, round 2: signed in again (the page's session read), the signed-out line of a write-again goes.
  const signedIn = input.signedIn;
  const signedInBefore = useRef(signedIn);
  useEffect(() => {
    const before = signedInBefore.current;
    signedInBefore.current = signedIn;
    const run = runRef.current;
    if (signedIn !== true || before === true || run === null) return;
    commit(run, (current) => current.againLine === "SIGNED_OUT" ? { ...current, againLine: null } : current);
  }, [signedIn, commit]);

  const holdMenu = input.holdMenu === true;
  useEffect(() => {
    if (holdMenu) return;
    const run = runRef.current;
    const again = readingRef.current?.again ?? null;
    if (run !== null && again !== null && again.landed !== null) swapAgain(run, again.no, again.landed);
  }, [holdMenu, swapAgain]);

  // Leaving the page stops the reading (the calls already asked run on and count, Calls item 8).
  useEffect(() => stop, [stop]);

  // Task 76e (answers Q8 and S1 A): a kept step 2 opens as its own reading once the page reads its line, before the browser
  // paints and before the reading below could post; nothing is asked. The same kept object opens once.
  const { kept } = input;
  const opened = useRef<V4StartKept | null>(null);
  useBrowserLayoutEffect(() => {
    if (kept === undefined || kept === opened.current || keptLineOf(kept) !== questionLine) return;
    opened.current = kept;
    stop();
    const { goOn: goes } = kept;
    if (goes?.how === "AGAIN") {
      // Nothing came of it: the reading effect below reads the line anew.
      setReading(null);
      return;
    }
    const run = freshRun();
    for (const [members, words] of keptWritten(kept)) run.written.set(members, words);
    run.checkRequest = keptCheckOf(kept, latest.current, goes?.level ?? null);
    runRef.current = run;
    const written = writtenOf(run.written);
    let restored: Reading;
    if (goes !== undefined && goes.how !== "LAND") {
      run.goOn = { how: goes.how, kept };
      run.level = goes.level;
      restored = goingOnReading(kept, questionLine, goes.level, written);
      // It asks once the room is read; a room that never comes does not hold the card for ever.
      run.giveUp = setTimeout(() => {
        run.giveUp = null;
        endNone(run, "DEADLINE", "TOO_SLOW");
      }, START_PAGE_WAITS.giveUpMs);
    } else {
      restored = keptReading(kept, questionLine, goes?.level ?? latest.current.readingLevel, written, latest.current.freePlan);
    }
    readingRef.current = restored;
    setReading(restored);
  }, [endNone, kept, questionLine, stop]);

  // Effects read primitives only. A new read line stops the old reading; the line is read once, when active with the step on.
  // read-f1: a stale reading is read again when the page makes the hook inactive and then active with the same line (Back,
  // then Next), and so is one whose check at Next found the AIs busy: the only ways the same line is read again. Once its paths
  // were asked for, the question's own check has passed: it stays, and "Show me the paths" asks again with it.
  const away = useRef(false);
  useEffect(() => {
    if (readingRef.current !== null && readingRef.current.line !== questionLine) {
      stop();
      setReading(null);
    }
    if (!active) {
      away.current = true;
      return;
    }
    const back = away.current;
    away.current = false;
    if (!listsOn) {
      // The room is read and this site has no start step any more: a reading that was to go on ends as any would.
      if (roomRead && runRef.current?.goOn != null) {
        runRef.current.goOn = null;
        endNone(runRef.current, "OFF", noneLineOf("OFF"));
      }
      // Its paths were refused at Start: Back, then Next leaves them, and Start sends the question, as on any site with no start step.
      if (noStartStep && back && readingRef.current?.phase === "STALE") {
        stop();
        setReading(null);
      }
      return;
    }
    if (back && (readingRef.current?.phase === "STALE" || (readingRef.current?.phase === "NONE" && readingRef.current.noneLine === "BUSY"))) stop();
    const going = runRef.current?.goOn ?? null;
    if (going !== null) {
      goOn(runRef.current!, going);
      return;
    }
    if (readingRef.current !== null) return;
    begin(questionLine);
  }, [active, questionLine, listsOn, roomRead, noStartStep, kept, begin, endNone, goOn, stop]);

  // `online` follows the browser; back online the offline line goes (the list is still missing) and nothing is asked again.
  useEffect(() => {
    const up = (): void => {
      onlineRef.current = true;
      setOnline(true);
      const run = runRef.current;
      if (run !== null) {
        commit(run, (current) => current.phase === "NONE" && current.noneLine === "OFFLINE" ? { ...current, noneLine: "PASSING" } : current);
        commit(run, (current) => current.againLine === "OFFLINE" ? { ...current, againLine: null } : current);
      }
    };
    const down = (): void => {
      onlineRef.current = false;
      setOnline(false);
    };
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, [commit]);

  const onlyHears = useCallback((): boolean =>
    runRef.current !== null && runRef.current.joining !== null && readingRef.current !== null && WAITING.has(readingRef.current.phase), []);

  const own = reading !== null && reading.line === questionLine ? reading : null;
  const phase: StartCardPhase = own !== null ? own.phase : listsOn ? "IDLE" : "OFF";
  const plan = own?.plan ?? null;
  const width = plan?.width ?? widthBeforeLanding(own?.wantedWidth ?? null, room, freePlan);
  const sharePercent = startPathsShare(input.shareRoom === undefined ? room : input.shareRoom, plan?.paths.length ?? width);
  const narrowedTo = narrowedToOf(plan, room, freePlan);
  const noneLine = own?.phase === "NONE" ? own.noneLine : null;
  const startReady = startReadyOf(phase, noneLine, online, narrowedTo);

  const written = own?.written ?? NO_WRITTEN;
  const askingNow = own?.asking ?? NO_ASKING;
  const asked = useMemo(() => written.length + askingNow.length === 0 ? NONE_ASKED
    : new Set([...written.map((one) => one.members), ...askingNow]), [written, askingNow]);

  // Task 69: a change of the share while the plan is on screen shows its grey change for 2 s (the landing itself is no change).
  const [shareDelta, setShareDelta] = useState<number | null>(null);
  const lastShare = useRef<Readonly<{ planned: boolean; percent: number | null }>>({ planned: false, percent: null });
  const deltaTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const planned = plan !== null;
  useEffect(() => {
    const before = lastShare.current;
    lastShare.current = { planned, percent: sharePercent };
    if (!before.planned || !planned || before.percent === null || sharePercent === null || before.percent === sharePercent) return;
    if (deltaTimer.current !== null) clearTimeout(deltaTimer.current);
    setShareDelta(sharePercent - before.percent);
    deltaTimer.current = setTimeout(() => {
      deltaTimer.current = null;
      setShareDelta(null);
    }, START_PAGE_WAITS.deltaShowMs);
  }, [planned, sharePercent]);
  useEffect(() => () => {
    if (deltaTimer.current !== null) clearTimeout(deltaTimer.current);
  }, []);

  /** COMBINE_FAILED (the person's own words are back, or the joined ones stay) for the path still being written with these members. */
  const failCombine = useCallback((run: Run, key: string, members: string, quiet = false): void => {
    commit(run, (current) => {
      if (current.plan === null || !writingWith(current.plan, key, members)) return current;
      const plan = pathPlanReduce(current.plan, { type: "COMBINE_FAILED", key, ...(quiet ? { quiet: true as const } : {}) }).plan;
      return plan === current.plan ? current : { ...current, plan };
    });
  }, [commit]);

  /**
   * The paths being written (choose-d2, choose-f10): the AI's words already written in this reading for the same members land
   * at once (COMBINE_WRITTEN, no call). `may`: the person pressed "Write the joined path", or Start: a path on the list with no
   * words and no call for its members then gets one combine call, with the read line, the check and the menu id. Its AI words are
   * kept for these members and land; NONE, a failure or the combine wait (the call stopped first, so a late answer cannot land)
   * keep the joined words (FALLBACK), and the next time asks again. A stale reading starts no call; a call already asked finishes.
   * A path left with no call (an Undo back to a writing that failed since) is not being written any more: it says so at once.
   */
  const combine = useCallback((run: Run, may: boolean): void => {
    const asking = (of: Run): void => commit(of, (now) => ({ ...now, asking: [...of.combining.values()].map((one) => one.members) }));
    const current = readingRef.current;
    if (current === null || runRef.current !== run || current.plan === null) return;
    /** One combine call for one path being written. */
    const ask = (key: string, members: readonly StartCombineMember[], membersKey: string, context: StartCombineRequest["context"]): void => {
      const call = callOf(run);
      const menus = run.menus;
      /** The list was written again since: these words are of use only when every path they are for is the person's own. */
      const replaced = (): boolean => runRef.current !== run || (run.menus !== menus && !isOwnMembersKey(membersKey));
      run.combining.set(key, { members: membersKey, call });
      asking(run);
      let done = false;
      const settle = (answer: StartCombineResponse | null): void => {
        if (done) return;
        done = true;
        clearWait(run, wait);
        if (run.combining.get(key)?.call === call) run.combining.delete(key);
        if (replaced()) return;
        asking(run);
        if (answer !== null && answer.source === "AI") {
          run.written.set(membersKey, { title: answer.title, question: answer.question, combineRef: answer.combine_ref });
          // Task 76m: the card's state holds them too (saved even when the path was undone before they came).
          commit(run, (now) => ({ ...now, written: writtenOf(run.written) }));
          combine(run, false);
        } else {
          failCombine(run, key, membersKey);
        }
      };
      const arm = (): Timer => waitOn(run, START_PAGE_WAITS.combineMs, () => {
        call.abort();
        settle(null);
      });
      let wait = arm();
      const request: StartCombineRequest = { context, reading_level: latest.current.readingLevel, members: [...members] };
      sentByPress(() => contractClient.startPathCombine(request, call.signal), {
        stop: () => { clearWait(run, wait); }, again: () => { wait = arm(); }
      }).then(settle, (error: unknown) => {
        if (done || runRef.current !== run) return;
        if (isStale(error) && run.menus === menus) endStale(run);
        settle(null);
      });
    };
    const onList = new Set(current.plan.paths);
    for (const path of [...current.plan.paths, ...current.plan.more]) {
      if (path.wording !== "WRITING") continue;
      const members = pathPlanCombineMembers(path);
      const membersKey = combineMembersKey(members);
      const words = run.written.get(membersKey);
      if (words !== undefined) {
        commit(run, (now) => {
          if (now.plan === null || !writingWith(now.plan, path.key, membersKey)) return now;
          const plan = pathPlanReduce(now.plan, { type: "COMBINE_WRITTEN", key: path.key, ...words }).plan;
          return plan === now.plan ? now : { ...now, plan };
        });
        continue;
      }
      if (run.combining.get(path.key)?.members === membersKey) continue;
      const now = readingRef.current;
      if (!may || !onList.has(path) || now === null || now.phase === "STALE" || now.menu === null || now.checkRef === null || now.checkedLine === null) {
        failCombine(run, path.key, membersKey, !may);
        continue;
      }
      ask(path.key, members, membersKey, { kind: "MENU", question_line: now.checkedLine, check_ref: now.checkRef, menu_id: now.menu.menu.menu_id });
    }
  }, [commit, endStale, failCombine]);

  const dispatch = useCallback((action: PathPlanAction): PathPlanRefusal | null => {
    const run = runRef.current;
    const current = readingRef.current;
    if (run === null || current === null || current.line !== latest.current.questionLine) return null;
    if (current.plan === null) {
      // The list is still being read: a press on "how many paths" is kept for its landing. Nothing else can change a list not there yet.
      const { room, freePlan: free } = latest.current;
      if (action.type === "SET_WIDTH" && MAY_STILL_LAND.has(current.phase) && widthBeforeLanding(action.width, room, free) === action.width) {
        commit(run, (now) => (now.plan !== null || now.wantedWidth === action.width ? now : { ...now, wantedWidth: action.width }));
      }
      return null;
    }
    const before = current.plan;
    const result = pathPlanReduce(before, action);
    if (result.plan !== before) {
      // Undo gives back what was there: words that came since are not put into it.
      const plan = action.type === "UNDO" ? result.plan : withKnownWords(before, result.plan, run.written);
      commit(run, (now) => ({ ...now, plan, ownTwice: false }));
      combine(run, action.type === "WRITE_JOINED");
    }
    // An own path a full list left unticked is both: the changed plan, and why.
    return result.refusal;
  }, [combine, commit]);

  const chooseLanguage = useCallback((choice: "USE_REWRITE" | "KEEP_MINE"): void => {
    const run = runRef.current;
    const current = readingRef.current;
    if (run === null || current === null || current.phase !== "LANGUAGE_CHOICE" || current.languageOffer === null) return;
    const offer = current.languageOffer;
    const rewrite = choice === "USE_REWRITE";
    const languageChoice: QuestionLanguageChoice = rewrite
      ? { check_ref: offer.check_ref, choice, original_question_line: current.line }
      : { check_ref: offer.check_ref, choice };
    commit(run, (now) => ({ ...now, phase: "CHECKING", languageOffer: null, choiceMade: true, choice: { check_ref: offer.check_ref, choice },
      rewrite: rewrite ? { checkRef: offer.check_ref, original: current.line } : null }));
    // Intent first (Task 7): the choice goes with the check again, never with the lists.
    postCheck(run, { question_line: rewrite ? offer.proposed_question : current.line, site_language: latest.current.siteLanguage,
      reading_level: latest.current.readingLevel, question_language_choice: languageChoice });
  }, [commit, postCheck]);

  /**
   * ask-f13 ("Use my words instead"): after an accepted rewrite only, the person's own words are read fresh with KEEP_MINE
   * and the offer's check: a new reading (menu, lists, late lists, plan and progress start again). The page's calls of the
   * rewrite's reading stop here; the server's run on and count (Calls item 8), as when the line changes.
   */
  const keepMyWords = useCallback((): string | null => {
    const current = readingRef.current;
    if (current === null || current.rewrite === null || current.line !== latest.current.questionLine) return null;
    const { checkRef, original } = current.rewrite;
    stop();
    // Task 76e: a kept step 2 kept no offer; its person's words are read fresh with no choice (an offer may come again).
    begin(original, checkRef === null ? undefined : { check_ref: checkRef, choice: "KEEP_MINE" });
    return original;
  }, [begin, stop]);

  const markStale = useCallback((): void => {
    const run = runRef.current;
    if (run !== null) endStale(run);
  }, [endStale]);

  /** Which path on the list the person's own words fit inside (its key), else null. Nothing is asked on a stale reading. */
  const fitOwn = useCallback(async (text: string): Promise<string | null> => {
    const run = runRef.current;
    const current = readingRef.current;
    const ownText = text.trim();
    if (run === null || current === null || current.phase === "STALE" || current.checkRef === null || current.checkedLine === null
      || current.plan === null || current.plan.paths.length === 0 || ownText.length === 0 || ownText.length > START_STEP_LIMITS.ownTextMaxChars) {
      return null;
    }
    const request: StartFitRequest = { question_line: current.checkedLine, check_ref: current.checkRef, reading_level: latest.current.readingLevel,
      own_text: ownText, paths: current.plan.paths.map((path) => ({ key: path.key, title: path.title, question: path.question })) };
    const wait: { timer: ReturnType<typeof setTimeout> | null } = { timer: null };
    try {
      const answer = await new Promise<StartFitResponse | null>((resolve, reject) => {
        const stop = (): void => { if (wait.timer !== null) clearTimeout(wait.timer); };
        const arm = (): void => { wait.timer = setTimeout(() => { resolve(null); }, START_PAGE_WAITS.fitMs); };
        arm();
        sentByPress(() => contractClient.startPathFit(request, run.controller.signal), { stop, again: arm }).then(resolve, reject);
      });
      if (answer === null || answer.source !== "AI" || answer.fits_key === null || runRef.current !== run) return null;
      const key = answer.fits_key;
      return readingRef.current?.plan?.paths.some((path) => path.key === key) === true ? key : null;
    } catch (error) {
      if (isStale(error) && runRef.current === run) endStale(run);
      return null;
    } finally {
      if (wait.timer !== null) clearTimeout(wait.timer);
    }
  }, [endStale]);

  /**
   * Start asks an AI for every linked path that has no words, or an AI's words for other paths; never for one in the person's own.
   * Paths still being written then get at most the combine wait, then their joined words (FALLBACK), so nothing that fails here
   * holds the debate back. Each one's call (Task 71) is stopped first, so an answer for its members cannot land on it later.
   */
  const writtenOrJoined = useCallback(async (run: Run): Promise<void> => {
    commit(run, (now) => {
      if (now.plan === null) return now;
      const plan = pathPlanToWrite(now.plan).reduce((held, path) => pathPlanReduce(held, { type: "WRITE_JOINED", key: path.key, atStart: true }).plan, now.plan);
      return plan === now.plan ? now : { ...now, plan };
    });
    combine(run, true);
    const writing = (): boolean => readingRef.current?.plan?.paths.some((path) => path.wording === "WRITING") === true;
    if (writing()) {
      await new Promise<void>((resolve) => {
        const done = (): void => {
          clearTimeout(timer);
          waiters.current.delete(check);
          resolve();
        };
        const check = (): void => { if (!writing() || runRef.current !== run) done(); };
        const timer = setTimeout(done, START_PAGE_WAITS.combineMs);
        waiters.current.add(check);
      });
    }
    const still = readingRef.current?.plan?.paths.filter((path) => path.wording === "WRITING").map((path) => path.key) ?? [];
    for (const key of still) {
      const current = readingRef.current;
      if (current === null || current.plan === null || runRef.current !== run) return;
      run.combining.get(key)?.call.abort();
      const result = pathPlanReduce(current.plan, { type: "COMBINE_FAILED", key });
      if (result.plan !== current.plan) commit(run, (now) => ({ ...now, plan: result.plan }));
    }
  }, [combine, commit]);

  /**
   * What Start sends (Task 68's V4StartHandOver). `questionLine` is the box's line; the check is the read line's, exactly as
   * it was given. PERSON at READY: the plan (paths being written, asked now or before, wait at most the combine wait). AIS ("Just answer
   * it"): the menu's top paths at How wide, never the shaped plan. With no list: the check alone; before the reading: the
   * line alone. Never asked while Start is greyed (answer Q10).
   */
  const handOver = useCallback(async (asked: Readonly<{ chosenBy: "PERSON" | "AIS"; questionLine: string; forPurpose?: boolean }>): Promise<V4StartHandOver> => {
    const run = runRef.current;
    const current = readingRef.current;
    const given = latest.current;
    const mine = current !== null && current.line === given.questionLine ? current : null;
    const nowPhase: StartCardPhase = mine !== null ? mine.phase : given.room?.lists === "ON" ? "IDLE" : "OFF";
    const nowNarrowed = narrowedToOf(mine?.plan ?? null, given.room, given.freePlan);
    if (!startReadyOf(nowPhase, mine?.phase === "NONE" ? mine.noneLine : null, onlineRef.current, nowNarrowed)) {
      throw new TypeError("START_HAND_OVER_NOT_READY");
    }
    const questionLineOut = asked.questionLine;
    if (mine === null || run === null) return { questionLine: questionLineOut, ownWords: [] };
    const startCheck = mine.checkRef === null ? null
      : { ref: mine.checkRef, ...(mine.originalLine === null ? {} : { original_question_line: mine.originalLine }) };
    const withCheck = startCheck === null ? {} : { startCheck };
    if (mine.phase !== "READY" || mine.menu === null || mine.plan === null) return { questionLine: questionLineOut, ...withCheck, ownWords: [] };
    const menu = mine.menu;
    if (asked.chosenBy === "AIS") {
      // Answer Q8: never more paths than the room now allows (after a site update the person removed down to its widest, and
      // How wide may still say more); the server would refuse them as START_PATHS_NARROWED.
      const widest = widestOf(given.room, given.freePlan);
      const top = (asked.forPurpose === true ? pathPlanFromMenuForPurpose : pathPlanFromMenu)(menu.menu,
        widest === null ? mine.plan.width : Math.min(mine.plan.width, widest), given.freePlan);
      const late = lateListsOf(mine);
      const startPaths: StartPaths = { source: "MENU", menu, paths: [...pathPlanToStartPaths(top)], width: top.width, chosen_by: "AIS",
        ...(late.length === 0 ? {} : { late_lists: [...late] }) };
      return { questionLine: questionLineOut, ...withCheck, startPaths, ownWords: [] };
    }
    await writtenOrJoined(run);
    const now = readingRef.current;
    if (now === null || runRef.current !== run || now.plan === null || now.menu === null) throw new TypeError("START_HAND_OVER_NOT_READY");
    const plan = now.plan;
    // Review of Task 71: a late merge may land during the wait, so the menu, the plan and late_lists are all read now, from
    // one reading: the menu from before the wait with late_lists counted against the newer one would hold a list nowhere.
    const late = lateListsOf(now);
    const startPaths: StartPaths = { source: "MENU", menu: now.menu, paths: [...pathPlanToStartPaths(plan)],
      width: sentWidthOf(plan, given.room, given.freePlan), chosen_by: "PERSON",
      ...(late.length === 0 ? {} : { late_lists: [...late] }),
      ...(plan.questionSwap === null ? {} : { question_swap: { card_id: plan.questionSwap.cardId, original_question_line: plan.questionSwap.original } }) };
    return { questionLine: questionLineOut, ...withCheck, startPaths, ownWords: [...pathPlanOwnWords(plan)] };
  }, [writtenOrJoined]);

  const landedKeys = own?.landedKeys;
  const lateIdeas = plan === null || landedKeys === undefined ? 0
    : plan.more.filter((path) => path.isNew && !landedKeys.includes(path.key)).length;

  // Task 76e: what the server signed for this reading, once the check passed (one object per reading state, for Task 76f's saves).
  const signed = useMemo((): V4StartReading | null => {
    if (own === null || own.checkRef === null || own.checkedLine === null) return null;
    const end = endOf(own);
    return {
      check: { ref: own.checkRef, ...(own.originalLine === null ? {} : { original_question_line: own.originalLine }) },
      menu: own.menu, lateLists: lateListsOf(own), end,
      ...(end === "NONE" && own.noneReason !== null ? { noneReason: own.noneReason } : {}),
      checkedLine: own.checkedLine, readingLevel: own.level, language: own.language, seats: own.seats,
      listsAsked: own.listsAsked, listsFor: own.listsFor, ...(own.choice === undefined ? {} : { choice: own.choice })
    };
  }, [own]);

  return {
    phase,
    progress: own?.progress ?? null,
    plan,
    menu: own?.menu ?? null,
    dispatch,
    languageOffer: own?.languageOffer ?? null,
    chooseLanguage,
    refusal: own?.refusal ?? null,
    sharePercent,
    shareDelta: planned ? shareDelta : null,
    startReady,
    online,
    handOver,
    onlyHears,
    width,
    noneReason: own?.phase === "NONE" ? own.noneReason : null,
    noneLine,
    checkedLine: own?.checkedLine ?? null,
    fitOwn,
    markStale,
    narrowedTo,
    lateLists: own === null ? NO_LISTS : lateListsOf(own),
    lateIdeas,
    justLanded: own?.justLanded ?? false,
    keepMyWords,
    // Task 71: what the page's leave rule reads (Task 76c); the hook itself adds no beforeunload listener.
    shaped: plan !== null && (pathPlanChanged(plan) || plan.paths.some(isPersonPath)),
    reading: signed,
    written,
    asked,
    requestLists,
    listsFor: own?.listsFor ?? null,
    answersChanged: own !== null && own.phase === "READY" && own.listsFor !== null && !sameMaterial(materialOf(input.box, own), own.listsFor),
    writeAgain,
    writingAgain: own?.again !== null && own?.again !== undefined,
    againLine: own !== null && own.phase === "READY" && own.again === null ? own.againLine : null,
    againNothing: own !== null && own.phase === "READY" && own.again === null && own.againNothing,
    ownLeftOut: own?.ownLeftOut ?? 0,
    ownTwice: own !== null && own.phase === "READY" && own.ownTwice
  };
}
