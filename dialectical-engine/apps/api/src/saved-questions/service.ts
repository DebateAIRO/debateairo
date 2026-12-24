import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  CRISIS_SUPPORT_OFFERED, PurposeAnswerSchema, QuestionLanguageChoiceSchema, SAVED_QUESTION_LIMITS, SENSITIVE_DATA_CONSENT_REQUIRED, START_PATHS_STALE, SavedQuestionCreateSchema,
  SavedQuestionDocSchema, SavedQuestionSaveSchema, crisisCheckOverlong, detectCrisis, savedClarifyOf, savedQuestionDocFits, savedQuestionFromPage,
  savedQuestionFromStore, savedQuestionOwnWords, savedQuestionTitleOf, savedQuestionToStore,
  START_STEP_LIMITS, startListNosOfMenu, type AskClarifyResponse, type PurposeAnswer, type QuestionLanguageChoice, type SavedQuestionDoc, type SavedQuestionList, type SavedQuestionRead,
  type SavedQuestionRefusal, type SavedQuestionWritten, type SignedStartList, type SignedStartMenu, type StartStepNoneReason
} from "@debateai/contract";
import {
  SavedQuestionKeyUnresolvedError, decrypt, encrypt, generateDek, savedQuestionKeyId, type AeadAad, type CryptoEnvelope,
  type SavedQuestionKeyStore, type SavedQuestionUnfinishedMark
} from "@debateai/crypto";
import { TypedDomainError } from "@debateai/kernel";
import { PREVIEW_TEAM_ONLY } from "@debateai/providers";
import type { DebateShapePlanKey } from "@debateai/register";
import {
  startBoxHashOf, startBoxHashOfRef, startQuestionHashOf, startRefQuestionOf, startRefVersionOf, startTryRefOfCheck, verifyStartCheck, verifyStartList, verifyStartMenu, type StartRefCheck,
  type StartStepKey
} from "../start-step/signing.js";
import type { MapAngle } from "@debateai/map";
import type { StartKeptOf, StartListsKept, StartListsSoFar } from "../start-step/step.js";
import type { SavedQuestionStore, SavedQuestionWrite } from "./store.js";

/**
 * V4 start step, Task 39e (saved questions spec 2026-11-04 §3.1-§3.7, §3.10, §3.12, §3.14; owner answers S3 A, S4 A, Q1, Q8): THE
 * SERVICE behind the five saved-question routes and the removal at Start. The account keeps step 2 exactly as the page sent it (the
 * document's JSON text), each question sealed under a 32-byte key of its own that the person's user key wraps (`saved-question:<id>:v1`,
 * the question-key store of Task 39d), so Delete and Start, which destroy that key first, leave nothing that can be opened. A save is
 * kept only when the reading in it is this person's one reading, signed by this server; Pick up says whether it still holds under
 * today's key and plan. The account always comes from the sign-in, never from the body. No log line carries a word, a key or a key
 * file's path: `report` gets a code and, at most, the question's id.
 */
export type SavedQuestionCaller = Readonly<{ ownerRef: string; userId: string }>;
/** startStepBindingOf (Task 30) without its version: whose reading it must be, and the plan it is compared with. */
export type SavedQuestionBinding = Readonly<{ ownerScope: string; planKey: DebateShapePlanKey }>;
/**
 * What only the request knows (Task 39e ruling): the person's data consent, the preview team and the start step's binding, each read
 * as POST /v1/asks and the step before Start read them. Read lazily and in the spec's order: the consent only once the crisis check
 * has passed, the binding only after the consent and the team.
 */
export type SavedQuestionGate = Readonly<{
  teamAdmits: boolean;
  consentGiven(): Promise<boolean>;
  bindingOf(): Promise<SavedQuestionBinding | null>;
}>;

export type SavedQuestionRefusedCode = SavedQuestionRefusal | typeof CRISIS_SUPPORT_OFFERED | typeof SENSITIVE_DATA_CONSENT_REQUIRED
  | typeof PREVIEW_TEAM_ONLY | "MALFORMED_REQUEST";
/** A refusal the routes answer with its own status; `revision` is the current one on SAVED_QUESTION_REVISION. Carries no words. */
export class SavedQuestionRefused extends Error {
  constructor(readonly code: SavedQuestionRefusedCode, readonly revision?: number) {
    super(code);
    this.name = "SavedQuestionRefused";
  }
}

/**
 * What the AIs have given, for the question the account already keeps. The lists and the menu name the reading they are of by its check
 * (which carries the reading's try); the clarifying questions, asked for the line alone, by the line.
 */
export type SavedQuestionFinished =
  | Readonly<{ kind: "LISTS"; readLine: string; readingLevel: string }> & StartListsSoFar
  | Readonly<{ kind: "MENU"; readLine: string; readingLevel: string; checkRef: string; menu: SignedStartMenu }>
  | Readonly<{ kind: "CLARIFY"; readLine: string; clarify: AskClarifyResponse }>;

export interface SavedQuestionService {
  list(caller: SavedQuestionCaller, gate: SavedQuestionGate): Promise<SavedQuestionList>;
  create(caller: SavedQuestionCaller, body: unknown, gate: SavedQuestionGate): Promise<SavedQuestionWritten>;
  save(caller: SavedQuestionCaller, id: string, body: unknown, gate: SavedQuestionGate): Promise<SavedQuestionWritten>;
  /** null: no such question of this person (missing, another person's, or its key already gone, which deletes the row). */
  read(caller: SavedQuestionCaller, id: string, gate: SavedQuestionGate): Promise<SavedQuestionRead | null>;
  /**
   * What the AIs have given, as each answer comes, put into this person's kept copy of the same reading, so a reload finds it and nothing
   * is asked twice. It only ever completes a copy that is there (one is made by the page's first save, after the check has passed): it
   * makes none, changes nothing of the person's own, and leaves another person's alone. `id`: the one copy it is for, where that is known;
   * no other is then opened. KEPT: a copy took it. Never throws.
   */
  finish(caller: SavedQuestionCaller, binding: SavedQuestionBinding, finished: SavedQuestionFinished, id?: string): Promise<"KEPT" | "NOTHING">;
  /**
   * How far the reading of these very words at this level has come, as this person's kept copy holds it; null: no such copy, or one that
   * no longer verifies on today's plan. `id`: the one copy to look at, where that is known. `of`: the reading that asks, by its try and
   * the box material of its paths. The account may keep these words more than once: a copy of another try or of other answers is then
   * passed over, and one that does not say its answers yet is taken only when no copy says these. Never throws.
   */
  keptReading(caller: SavedQuestionCaller, binding: SavedQuestionBinding, asked: Readonly<{ readLine: string; readingLevel: string; of?: StartKeptOf }>, id?: string):
    Promise<StartListsKept | null>;
  /**
   * The readings that stopped before their end and may be taken up now, told by the mark beside each one's key alone: no question is opened,
   * no key is used, no database is read. `waiting`: a mark is there that may still be taken up, now or later. `look`: read the marks even
   * when this process last found none and has made none since (another process may have left one).
   */
  stopped(now: Date, look: boolean): Promise<Readonly<{ due: readonly StoppedReading[]; waiting: boolean }>>;
  /**
   * One of them taken up, by one server at a time. This is where its copy is opened, so whoever calls it has first made sure that the account
   * is active, consents, has a plan and has room. null: nothing to take up (finished, deleted, begun again meanwhile, or read on a plan that
   * is not today's), and then its mark goes too. Its row and its mark are written once, as they are, before it is opened: when either
   * cannot be, it throws SavedQuestionUnwritableError and nothing was opened.
   */
  takeUp(caller: SavedQuestionCaller, binding: SavedQuestionBinding, id: string, now: Date): Promise<InterruptedReading | null>;
  /**
   * How it went. AGAIN: no AI could be reached (or none could be asked), so it may be taken up again later, at most STOPPED_READING.tries
   * times in all. HELD: a call was not sent, and that uses no try. OVER: what could be done is done; anything still missing is for the
   * person's own Next. Opens nothing.
   */
  takenUp(reading: StoppedReading, how: "AGAIN" | "HELD" | "OVER", now: Date): Promise<void>;
  /**
   * 0294: a debate was accepted from this question. The question stays kept with its key, away from `list`, and comes back when
   * the person takes the debate back; an unfinished reading of it is not taken up meanwhile. Absent: no question is ever put away.
   */
  hold?(caller: SavedQuestionCaller, id: string, runId: string): Promise<void>;
  /**
   * 0294: the questions put away whose debate can go back in line no more, whoever started it, removed as Delete removes one. `userOf`: the active
   * account behind an owner. One that cannot be removed now is tried again at the next pass. How many went.
   */
  removeServed?(userOf: (ownerRef: string) => Promise<string | null>): Promise<number>;
  /**
   * The person's Delete: kept now, carried out by the site a few seconds later (`remove`), so it happens also when the page is closed. From
   * now on the question is in no list and is read by nobody. Without a place to keep the Delete the question is removed at once.
   */
  removeSoon(caller: SavedQuestionCaller, id: string): Promise<void>;
  /** Undo of that Delete. False: the question is gone. */
  keep(caller: SavedQuestionCaller, id: string): Promise<boolean>;
  /** The removal itself, at Start and when a Delete's moment has come: the key destroyed and read back absent, then the row. Another person's id destroys nothing. */
  remove(caller: SavedQuestionCaller, id: string): Promise<void>;
}

/** A kept question's row or its mark cannot be written now: what an AI gave could not be kept either. Carries no id. */
export class SavedQuestionUnwritableError extends Error {
  constructor() {
    super("SAVED_QUESTION_UNWRITABLE");
    this.name = "SavedQuestionUnwritableError";
  }
}

/**
 * What a reading that stopped was asked with, as its copy holds it: the check it is written under, and the question box and the answers the
 * person asked these paths for.
 */
export type InterruptedReading = Readonly<{ readLine: string; readingLevel: SavedQuestionDoc["reading"]["reading_level"];
  choice: QuestionLanguageChoice | null; checkRef: string; askedFor: Readonly<{ line: string; answers: readonly PurposeAnswer[] }> }>;

/** A reading its mark says has stopped, whose it is, and how often it was taken up with no AI to be reached. */
export type StoppedReading = Readonly<{ id: string; ownerRef: string; tries: number }>;

/**
 * When a reading counts as stopped and is taken up. One that still runs is heard of at least every `quietMs` (a list writer has two and a
 * half minutes at most, START_STEP_TIMING). After a try that reached no AI, the next comes `againMs` later, longer than the ten minutes this
 * process remembers an answer; after `tries` of them, or a day, it is left for the person's own Next.
 */
export const STOPPED_READING = Object.freeze({ quietMs: 180_000, againMs: 900_000, tries: 3, withinMs: 86_400_000 });
/** How often the copy says again that its reading runs, with nothing new to keep. */
const HEARD_AGAIN_MS = 60_000;

/** `leaving`: the person's questions whose Delete was pressed. */
export type SavedQuestionDeletions = Readonly<{
  ask(ownerRef: string, id: string, afterMs: number): Promise<"ASKED" | "GONE">;
  keep(ownerRef: string, id: string): Promise<"KEPT" | "GONE">;
  leaving(ownerRef: string): Promise<readonly string[]>;
}>;
/** How long a pressed Delete can be taken back: the page's own Undo runs as long, and this leaves its request time to arrive. */
export const SAVED_QUESTION_DELETE_DEFAULTS = Object.freeze({ undoMs: 7_000 });

/** 0293's rows, as 0294 reads them (packages/db RunWaitRepository): which kept question a run was started from. */
export type WaitingQuestionPort = Readonly<{
  holdQuestion(ownerRef: string, savedQuestionId: string, runId: string): Promise<"HELD" | "GONE">;
  questionsAway(ownerRef: string): Promise<ReadonlySet<string>>;
  servedQuestions(limit: number): Promise<ReadonlyArray<Readonly<{ ownerRef: string; savedQuestionId: string }>>>;
}>;
/** The most questions one pass removes; the rest wait for the next minute's. */
const SERVED_REMOVED_AT_ONCE = 100;

export type SavedQuestionServiceDeps = Readonly<{
  store: SavedQuestionStore;
  /** Absent: a question is removed as soon as its debate is accepted, waiting or not. */
  waiting?: WaitingQuestionPort;
  keys: SavedQuestionKeyStore;
  /** Task 31's start-step key (what signs the references), never a question's key. Absent: SAVED_QUESTIONS_OFF. */
  key: StartStepKey | undefined;
  newId?: () => string;
  clock?: () => Date;
  /** Where a pressed Delete is kept until the site carries it out. */
  deletions?: SavedQuestionDeletions;
  /** One content-free log line: a code, and at most the question's id. */
  report(code: string, id?: string): void;
}>;

/** The AAD each part is sealed under: the row's id, the part, "run:none" (a saved question is not a run), the owner and the key's name. */
export function savedQuestionAad(column: "title" | "content", id: string, ownerRef: string): AeadAad {
  return ["identity", `saved_question.${column}_ciphertext`, id, "run:none", ownerRef, savedQuestionKeyId(id), "1"];
}

const refused = (code: SavedQuestionRefusedCode, revision?: number): never => { throw new SavedQuestionRefused(code, revision); };
const UTF8 = new TextDecoder("utf-8", { fatal: false });
type Parsed = ReturnType<typeof SavedQuestionDocSchema.parse>;

/**
 * Step 7: the reading is this person's one reading, signed by this server. The check, the menu and every late list verify with the
 * question, the version and the original not compared (Start compares those), so their only START_PATHS_STALE is the plan; every
 * reference carries the check's question hash, which is the read line's, and the check's version; the menu's lists and the late lists
 * do not overlap. Anything else that does not verify is SAVED_QUESTION_INVALID. "STALE": a plan changed (or a mix of plans), which a
 * save keeps and Pick up reads as NEEDS_READING.
 */
function readingOf(key: StartStepKey, binding: SavedQuestionBinding, reading: Parsed["reading"]): "READY" | "STALE" {
  const check: StartRefCheck = { ownerScope: binding.ownerScope, questionLine: null, planKey: binding.planKey, settingsVersion: null };
  let stale = false;
  const verified = (verify: () => unknown): void => {
    try {
      verify();
    } catch (error) {
      if (error instanceof TypedDomainError && error.code === START_PATHS_STALE) {
        stale = true;
        return;
      }
      refused("SAVED_QUESTION_INVALID");
    }
  };
  verified(() => verifyStartCheck(key, { ...check, ref: reading.check.ref, originalQuestionLine: undefined }));
  const menu = reading.menu;
  if (menu !== null) verified(() => verifyStartMenu(key, { ...check, signed: menu }));
  for (const signed of reading.late_lists) verified(() => verifyStartList(key, { ...check, signed }));
  const refs = [reading.check.ref, ...(menu === null ? [] : [menu.ref]), ...reading.late_lists.map((signed) => signed.ref)];
  const question = startRefQuestionOf(key, reading.check.ref);
  if (question === null || question !== startQuestionHashOf(reading.read_line) || refs.some((ref) => startRefQuestionOf(key, ref) !== question)) {
    refused("SAVED_QUESTION_INVALID");
  }
  const version = startRefVersionOf(key, reading.check.ref);
  if (version === null || refs.some((ref) => startRefVersionOf(key, ref) !== version)) refused("SAVED_QUESTION_INVALID");
  if (menu !== null) {
    const held = new Set(startListNosOfMenu(menu.menu));
    if (reading.late_lists.some((signed) => held.has(signed.list.list_no))) refused("SAVED_QUESTION_INVALID");
  }
  return stale ? "STALE" : "READY";
}

/**
 * Whether a copy's reading has something left to finish: it was begun and has no paths yet. One whose list writers have all ended with no
 * list is at its end: the person was told so, and only their own Next asks again.
 */
function toFinish(reading: SavedQuestionDoc["reading"]): boolean {
  return reading.menu === null && reading.unfinished !== undefined && !(reading.unfinished.lists_ended && reading.late_lists.length === 0);
}

/** The question box and the answers the page last asked its paths for, as it keeps them (savedQuestion.ts in the page). */
const PageListsForSchema = z.object({ line: z.string().min(1), answers: z.array(PurposeAnswerSchema) }).passthrough();
/** The box material the server's own half of a copy is of: what its lists or its paths were signed for, else what they were asked for. */
function boxOfReading(key: StartStepKey, reading: SavedQuestionDoc["reading"]): string | null {
  const signed = reading.menu?.ref ?? reading.late_lists[0]?.ref;
  if (signed !== undefined) return startBoxHashOfRef(key, signed);
  const asked = reading.asked_for;
  return asked === undefined ? null : startBoxHashOf(asked.line, asked.answers);
}
/**
 * The box material a copy is for: the server's half when it holds something of a reading, else what the page last asked for (its
 * `lists_for`); null: no paths were asked for yet ("Show me the paths" was not pressed), or the copy does not say.
 */
function boxOfCopy(key: StartStepKey, doc: SavedQuestionDoc): string | null {
  const signed = boxOfReading(key, doc.reading);
  if (signed !== null) return signed;
  const asked = PageListsForSchema.safeParse((doc.page as Readonly<{ lists_for?: unknown }>).lists_for);
  return asked.success ? startBoxHashOf(asked.data.line, asked.data.answers) : null;
}
/**
 * Whether the page's own half says what its paths were asked for. The server writes nothing in that half but `kept_clarify` (withKeptClarify),
 * which a page leaves out when it compares: an open page would take anything else for another window's change.
 */
const pageSaysAskedFor = (doc: SavedQuestionDoc): boolean => (doc.page as Readonly<{ lists_for?: unknown }>).lists_for !== undefined;
/** `doc` with a clarifying reply kept whole beside its reading (`kept_clarify`); as it is where there is none to keep. */
function withKeptClarify(doc: SavedQuestionDoc, whole: AskClarifyResponse | undefined): SavedQuestionDoc {
  return whole === undefined ? doc : { ...doc, page: { ...doc.page, kept_clarify: whole } };
}

/** Whether a copy holds a clarifying reply of the AI: one the release before can only read as "no questions" stands beside it, whole. */
const holdsReply = (doc: SavedQuestionDoc): boolean => doc.reading.clarify?.source === "AI" || doc.page.kept_clarify !== undefined;
/**
 * The clarifying half of a page's save: the page's own, but where it has none, or has "no questions" (what a failed call leaves on a page
 * opened before an upload) while the copy holds the AI's reply, the copy's.
 */
function clarifyOf(sent: SavedQuestionDoc, kept: SavedQuestionDoc): SavedQuestionDoc["reading"]["clarify"] {
  return sent.reading.clarify === null || (!holdsReply(sent) && holdsReply(kept)) ? kept.reading.clarify : sent.reading.clarify;
}

/** A copy the page saves at the same moment moves its revision on; it is read again and completed as it then is, at most this often. */
const FINISH_TRIES = 4;

/**
 * The reading of a kept copy with what the AIs gave, or null when this is not its reading or it already holds it. The lists wait
 * beside the menu for the page to put together (at most what the wire carries), and until there is a menu the copy also holds what the
 * lists still missing are written from; a menu is taken when there is none yet, or as a later revision of the one there. With lists and no
 * menu yet the reading is unfinished (LEFT_EARLY), whatever the page last heard; a page from before opens such a copy as it always did.
 * Paths written again for other answers are of the same check and try, so what is given is also held to the box material (`b`) the copy is
 * for: lists written for one set of answers never stand beside another's. A copy that does not say what it is for is UNSAID, unless `unsaidToo`.
 */
function finishedReading(key: StartStepKey, ownerScope: string, copy: SavedQuestionDoc, finished: SavedQuestionFinished, now: Date, unsaidToo: boolean):
  SavedQuestionDoc["reading"] | "UNSAID" | null {
  const { reading } = copy;
  if (reading.read_line !== finished.readLine) return null;
  if (finished.kind === "CLARIFY") return holdsReply(copy) ? null : { ...reading, clarify: savedClarifyOf(finished.clarify).clarify };
  const tried = startTryRefOfCheck(key, ownerScope, finished.checkRef);
  if (tried === null || startTryRefOfCheck(key, ownerScope, reading.check.ref) !== tried || reading.reading_level !== finished.readingLevel) return null;
  const box = finished.kind === "MENU" ? startBoxHashOfRef(key, finished.menu.ref) : startBoxHashOf(finished.askedFor.line, finished.askedFor.answers);
  const copyBox = boxOfCopy(key, copy);
  if (copyBox === null && !unsaidToo) return "UNSAID";
  if (copyBox !== null && copyBox !== box) return null;
  const { none_reason: _missing, unfinished: _unfinished, asked_for: askedBefore, ...rest } = reading;
  if (finished.kind === "MENU") {
    const { menu } = finished;
    const before = reading.menu;
    if (before !== null && (before.menu.menu_id !== menu.menu.menu_id || before.menu.revision >= menu.menu.revision)) return null;
    const held = new Set(startListNosOfMenu(menu.menu));
    // A page that went right after "Show me the paths" had not saved what the lists were asked for: the copy goes on saying it.
    const askedFor = pageSaysAskedFor(copy) ? undefined : askedBefore;
    return { ...rest, menu, late_lists: reading.late_lists.filter((one) => !held.has(one.list.list_no)), end: before === null ? "LEFT_EARLY" : reading.end,
      ...(askedFor === undefined ? {} : { asked_for: askedFor }) };
  }
  const before = reading.unfinished;
  const unfinished = reading.menu !== null ? undefined : {
    angles: finished.angles.length === 0 ? before?.angles ?? []
      : finished.angles.map((angle) => ({ angle_id: angle.angleId, kind: angle.kind, label: angle.label, focus: angle.focus })),
    lists_ended: finished.ended, ...(finished.failed.length === 0 ? {} : { lists_failed: [...finished.failed] }), at: now.toISOString() };
  const soFar = unfinished === undefined ? {}
    : { unfinished, asked_for: { line: finished.askedFor.line, answers: finished.askedFor.answers.map((answer) => ({ ...answer })) } };
  const further = unfinished !== undefined && (before === undefined || unfinished.lists_ended !== before.lists_ended
    || (unfinished.lists_failed ?? []).join() !== (before.lists_failed ?? []).join()
    || (unfinished.angles.length > 0 && before.angles.length === 0) || now.getTime() - Date.parse(before.at) >= HEARD_AGAIN_MS);
  if (finished.lists.length === 0) {
    if (finished.noneReason !== null && reading.end === "LEFT_EARLY" && reading.menu === null && reading.late_lists.length === 0) {
      return { ...reading, ...soFar, end: "NONE", none_reason: finished.noneReason };
    }
    return further ? { ...reading, ...soFar } : null;
  }
  const there = new Set([...(reading.menu === null ? [] : startListNosOfMenu(reading.menu.menu)), ...reading.late_lists.map((one) => one.list.list_no)]);
  const fresh = finished.lists.filter((one) => !there.has(one.list.list_no)).slice(0, Math.max(0, START_STEP_LIMITS.lateListsMax - reading.late_lists.length));
  if (fresh.length === 0) return further ? { ...reading, ...soFar } : null;
  return reading.menu !== null ? { ...reading, late_lists: [...reading.late_lists, ...fresh] }
    : { ...rest, late_lists: [...reading.late_lists, ...fresh], ...soFar, end: "LEFT_EARLY" };
}

/**
 * The reading a page saves, with whatever the copy already holds of the same reading and the page does not: a page that lost its
 * connection saves the person's next change without the lists the server kept meanwhile, and they must not go with it. Another reading of
 * the words (another try, line or level, or paths asked for again with other answers) replaces the one there whole.
 */
function withWhatIsThere(key: StartStepKey, ownerScope: string, sent: SavedQuestionDoc, kept: SavedQuestionDoc): SavedQuestionDoc["reading"] {
  const { reading: mine } = sent;
  const { reading: there } = kept;
  const tried = startTryRefOfCheck(key, ownerScope, mine.check.ref);
  if (tried === null || startTryRefOfCheck(key, ownerScope, there.check.ref) !== tried || mine.read_line !== there.read_line
    || mine.reading_level !== there.reading_level) return mine;
  const box = boxOfCopy(key, sent);
  const boxThere = boxOfCopy(key, kept);
  if (box !== null && boxThere !== null && box !== boxThere) return { ...mine, clarify: clarifyOf(sent, kept) };
  const sameMenu = mine.menu === null || there.menu === null || mine.menu.menu.menu_id === there.menu.menu.menu_id;
  if (!sameMenu) return mine;
  const later = there.menu !== null && (mine.menu === null || there.menu.menu.revision > mine.menu.menu.revision);
  const menu = later ? there.menu : mine.menu;
  const inMenu = new Set(menu === null ? [] : startListNosOfMenu(menu.menu));
  const lists = new Map([...there.late_lists, ...mine.late_lists].filter((one) => !inMenu.has(one.list.list_no)).map((one) => [one.list.list_no, one]));
  const { none_reason: reason, ...rest } = mine;
  const waits = menu === null ? lists.size > 0 : mine.menu === null;
  const unfinished = menu === null ? there.unfinished : undefined;
  const askedFor = menu === null || !pageSaysAskedFor(sent) ? there.asked_for : undefined;
  return { ...rest, clarify: clarifyOf(sent, kept), menu, late_lists: [...lists.values()].slice(0, START_STEP_LIMITS.lateListsMax),
    end: waits ? "LEFT_EARLY" : mine.end, ...(waits || reason === undefined ? {} : { none_reason: reason }), ...(unfinished === undefined ? {} : { unfinished }),
    ...(askedFor === undefined ? {} : { asked_for: askedFor }) };
}

export function createSavedQuestionService(deps: SavedQuestionServiceDeps): SavedQuestionService {
  const { store, keys } = deps;
  const newId = deps.newId ?? randomUUID;
  const clock = deps.clock ?? (() => new Date());

  /** Whether a mark may be there: until this process has looked and found none, and again as soon as it writes one. */
  let marked = true;
  const markFailed = (id: string): void => { deps.report("api.saved_question.mark_failed", id); };
  async function mark(id: string, to: SavedQuestionUnfinishedMark | null): Promise<void> {
    if (to !== null) marked = true;
    await keys.markUnfinished(id, to);
  }

  /** What is written of one question goes in one after another, so that its mark always tells of the copy that is there. */
  const writing = new Map<string, Promise<unknown>>();
  async function oneAtATime<T>(id: string, work: () => Promise<T>): Promise<T> {
    const mine = (writing.get(id) ?? Promise.resolve()).then(work, work);
    writing.set(id, mine);
    try {
      return await mine;
    } finally {
      if (writing.get(id) === mine) writing.delete(id);
    }
  }

  /**
   * One copy written with its mark: the mark is there before an unfinished reading is, and gone before a finished one is, so a finished
   * copy is never one the server's own pass would open. A mark that cannot be written never keeps the copy from being kept.
   */
  function writtenWithMark(caller: SavedQuestionCaller, id: string, revision: number, reading: SavedQuestionDoc["reading"], parts: ReturnType<typeof sealed>):
    Promise<SavedQuestionWrite> {
    return oneAtATime(id, async () => {
      let before: SavedQuestionUnfinishedMark | null = null;
      try {
        before = await keys.unfinished(id);
        if (toFinish(reading)) await mark(id, { at: clock(), tries: before?.tries ?? 0, taken: before?.taken ?? false });
        else if (before !== null) await mark(id, null);
      } catch {
        markFailed(id);
      }
      let landed = false;
      try {
        const outcome = await store.save(caller.ownerRef, id, revision, parts.title, parts.content);
        landed = outcome.outcome === "SAVED";
        return outcome;
      } finally {
        if (!landed) await mark(id, before).catch(() => { markFailed(id); });
      }
    });
  }

  /** Whether the person pressed Delete on this question. */
  async function isLeaving(caller: SavedQuestionCaller, id: string): Promise<boolean> {
    return deps.deletions !== undefined && (await deps.deletions.leaving(caller.ownerRef)).includes(id);
  }

  /** Steps 2 to 7 of a first or later save, in the spec's order; nothing is stored or made before they all pass. */
  async function admitted(body: unknown, gate: SavedQuestionGate, first: boolean): Promise<Readonly<{ raw: SavedQuestionDoc; parsed: Parsed;
    revision: number }>> {
    const shape = first ? SavedQuestionCreateSchema.safeParse(body) : SavedQuestionSaveSchema.safeParse(body);
    if (!shape.success) return refused("MALFORMED_REQUEST");
    // The document as received: what is stored, and what is measured (a parse is a check, never the stored value).
    const raw = savedQuestionFromPage((body as Readonly<{ doc: SavedQuestionDoc }>).doc);
    const parsed = shape.data.doc;
    if (savedQuestionDocFits(raw) !== "FITS") return refused("SAVED_QUESTION_TOO_LARGE");
    // Only the person's own words. Each text is held to the check's cap for one text (a text that spells past it is answered as
    // a crisis would be, never checked in part). There is no cap on all of them together: a saved page keeps every rewrite and
    // Undo step, so a long ordinary page is larger than one Start, and the page's own size limit above already bounds the work.
    if (savedQuestionOwnWords(parsed).some((text) => crisisCheckOverlong(text) || detectCrisis(text).crisis)) return refused(CRISIS_SUPPORT_OFFERED);
    if (!await gate.consentGiven()) return refused(SENSITIVE_DATA_CONSENT_REQUIRED);
    if (!gate.teamAdmits) return refused(PREVIEW_TEAM_ONLY);
    const binding = deps.key === undefined ? null : await gate.bindingOf();
    if (deps.key === undefined || binding === null) return refused("SAVED_QUESTIONS_OFF");
    readingOf(deps.key, binding, parsed.reading);
    const revision = "revision" in shape.data && typeof shape.data.revision === "number" ? shape.data.revision : 1;
    return Object.freeze({ raw, parsed, revision });
  }

  /** Step 9: both parts sealed under the question's own key; the title as its UTF-8 text (at most 300 code units), the content as sent (savedQuestionToStore). */
  function sealed(key: Uint8Array, id: string, caller: SavedQuestionCaller, raw: SavedQuestionDoc, parsed: Parsed):
    Readonly<{ title: CryptoEnvelope; content: CryptoEnvelope }> {
    return Object.freeze({
      title: encrypt(key, Buffer.from(savedQuestionTitleOf(parsed), "utf8"), savedQuestionAad("title", id, caller.ownerRef)),
      content: encrypt(key, Buffer.from(JSON.stringify(savedQuestionToStore(raw)), "utf8"), savedQuestionAad("content", id, caller.ownerRef))
    });
  }

  /** One part opened under the question's own key (which the caller zeroes); SAVED_QUESTIONS_UNAVAILABLE when it does not open. */
  function opened(key: Uint8Array, envelope: CryptoEnvelope, column: "title" | "content", id: string, caller: SavedQuestionCaller): string {
    let plain: Buffer | undefined;
    try {
      plain = decrypt(key, envelope, savedQuestionAad(column, id, caller.ownerRef));
      return UTF8.decode(plain);
    } catch {
      return refused("SAVED_QUESTIONS_UNAVAILABLE");
    } finally {
      plain?.fill(0);
    }
  }

  /**
   * The question's key, or why not: GONE when no key is there (Delete or Start destroyed it), or when it is another person's (an id
   * that is not the caller's answers as a missing one); UNAVAILABLE when the caller's key is there but does not open.
   */
  async function keyOf(caller: SavedQuestionCaller, id: string): Promise<Buffer | "GONE" | "UNAVAILABLE"> {
    try {
      return await keys.load(id, caller);
    } catch (error) {
      if (!(error instanceof SavedQuestionKeyUnresolvedError)) throw error;
      if (!await keys.exists(id)) return "GONE";
      const owner = await keys.ownerRef(id).catch(() => null);
      return owner !== null && owner !== caller.ownerRef ? "GONE" : "UNAVAILABLE";
    }
  }

  /** A row whose key is gone can never be opened: it is removed (best effort; the next read or list tries again). */
  async function removeKeyless(caller: SavedQuestionCaller, id: string): Promise<void> {
    try {
      await store.remove(caller.ownerRef, id);
    } catch {
      deps.report("api.saved_question.keyless_row_remove_failed", id);
    }
  }

  async function bindingFor(gate: SavedQuestionGate): Promise<Readonly<{ key: StartStepKey; binding: SavedQuestionBinding }>> {
    const binding = deps.key === undefined ? null : await gate.bindingOf();
    return deps.key === undefined || binding === null ? refused("SAVED_QUESTIONS_OFF") : Object.freeze({ key: deps.key, binding });
  }

  /** A kept copy opened: its row's revision and its document; null when it is gone or cannot be read. */
  async function openedDoc(caller: SavedQuestionCaller, id: string): Promise<Readonly<{ revision: number; raw: SavedQuestionDoc }> | null> {
    const row = await store.read(caller.ownerRef, id);
    if (row === null || row.content === null) return null;
    const own = await keyOf(caller, id);
    if (typeof own === "string") return null;
    try {
      const raw = savedQuestionFromStore(JSON.parse(opened(own, row.content, "content", id, caller))) as SavedQuestionDoc;
      return SavedQuestionDocSchema.safeParse(raw).success ? Object.freeze({ revision: row.revision, raw }) : null;
    } finally {
      own.fill(0);
    }
  }

  /** What a page saves, completed with what the copy it was made from already holds (withWhatIsThere); as sent when that cannot be told or kept. */
  async function wholeOf(caller: SavedQuestionCaller, id: string, revision: number, raw: SavedQuestionDoc, parsed: Parsed, gate: SavedQuestionGate):
    Promise<Readonly<{ raw: SavedQuestionDoc; parsed: Parsed }>> {
    const sent = { raw, parsed };
    const { key, binding } = await bindingFor(gate);
    const there = await openedDoc(caller, id).catch(() => null);
    // Another revision: the save itself is refused.
    if (there === null || there.revision !== revision) return sent;
    const reading = withWhatIsThere(key, binding.ownerScope, raw, there.raw);
    // Questions taken from the copy come with the whole reply that stands beside them there.
    const whole = withKeptClarify({ ...raw, reading }, reading.clarify !== raw.reading.clarify ? there.raw.page.kept_clarify : undefined);
    const checked = SavedQuestionDocSchema.safeParse(whole);
    if (!checked.success || savedQuestionDocFits(whole) !== "FITS") return sent;
    try {
      readingOf(key, binding, checked.data.reading);
    } catch (error) {
      if (error instanceof SavedQuestionRefused) return sent;
      throw error;
    }
    return { raw: whole, parsed: checked.data };
  }

  /**
   * One kept copy completed with what the AIs finished: KEPT, not this copy's (OTHER), saved by the page meanwhile (AGAIN), or of the same
   * reading and silent on the answers its paths are for (UNSAID, unless `unsaidToo`).
   */
  async function finishOne(key: StartStepKey, caller: SavedQuestionCaller, binding: SavedQuestionBinding, id: string,
    finished: SavedQuestionFinished, unsaidToo: boolean): Promise<"KEPT" | "OTHER" | "AGAIN" | "UNSAID"> {
    const row = await store.read(caller.ownerRef, id);
    if (row === null || row.content === null) return "OTHER";
    const own = await keyOf(caller, id);
    if (typeof own === "string") return "OTHER";
    try {
      const raw = savedQuestionFromStore(JSON.parse(opened(own, row.content, "content", id, caller))) as SavedQuestionDoc;
      if (!SavedQuestionDocSchema.safeParse(raw).success) return "OTHER";
      const reading = finishedReading(key, binding.ownerScope, raw, finished, clock(), unsaidToo);
      if (reading === null) return "OTHER";
      if (reading === "UNSAID") return reading;
      const doc = withKeptClarify({ ...raw, reading }, finished.kind === "CLARIFY" ? savedClarifyOf(finished.clarify).kept_clarify : undefined);
      const parsed = SavedQuestionDocSchema.safeParse(doc);
      if (!parsed.success || savedQuestionDocFits(doc) !== "FITS") return "OTHER";
      // The same proof a save asks for: this person's one reading, signed by this server.
      readingOf(key, binding, parsed.data.reading);
      const parts = sealed(own, id, caller, doc, parsed.data);
      const outcome = await writtenWithMark(caller, id, row.revision, reading, parts);
      return outcome.outcome === "SAVED" ? "KEPT" : outcome.outcome === "REVISION" ? "AGAIN" : "OTHER";
    } finally {
      own.fill(0);
    }
  }

  /** The copies to look through: the one named, or every one the account keeps, the newest first. */
  async function copiesOf(caller: SavedQuestionCaller, only: string | undefined): Promise<readonly string[]> {
    return only !== undefined ? [only] : (await store.list(caller.ownerRef, SAVED_QUESTION_LIMITS.kept)).map((row) => row.id);
  }

  /** Delete, the removal at Start and the pass over the questions whose debate started later: one way to remove a question. */
  async function removeOne(caller: SavedQuestionCaller, id: string): Promise<void> {
    // 1. The row as the caller's: a missing id, or another person's, destroys nothing.
    if (await store.read(caller.ownerRef, id) === null) return;
    // 2. The key file must name the same owner; a key already gone skips to the row.
    let owner: string | null;
    try {
      owner = await keys.ownerRef(id);
    } catch (error) {
      if (!(error instanceof SavedQuestionKeyUnresolvedError)) return refused("SAVED_QUESTIONS_UNAVAILABLE");
      if (await keys.exists(id).catch(() => true)) return refused("SAVED_QUESTIONS_UNAVAILABLE");
      owner = null;
    }
    if (owner !== null) {
      if (owner !== caller.ownerRef) {
        deps.report("api.saved_question.key_owner_mismatch", id);
        return refused("SAVED_QUESTIONS_UNAVAILABLE");
      }
      // 3. Destroy the key and read back that it is gone; otherwise the row stays.
      try {
        await keys.destroy(id);
      } catch {
        return refused("SAVED_QUESTIONS_UNAVAILABLE");
      }
      if (await keys.exists(id).catch(() => true)) return refused("SAVED_QUESTIONS_UNAVAILABLE");
    }
    // 4. Only then the row. A failure here leaves a row without a key, which the next list or read removes.
    await store.remove(caller.ownerRef, id);
  }

  const { waiting } = deps;
  return Object.freeze({
    ...(waiting === undefined ? {} : {
      async hold(caller: SavedQuestionCaller, id: string, runId: string): Promise<void> {
        await waiting.holdQuestion(caller.ownerRef, id, runId);
        // Its reading is the debate's now: nothing is asked for it with nobody there.
        await oneAtATime(id, async () => {
          if (await keys.unfinished(id) !== null) await mark(id, null);
        }).catch(() => { markFailed(id); });
      },
      async removeServed(userOf: (ownerRef: string) => Promise<string | null>): Promise<number> {
        let removed = 0;
        for (const { ownerRef, savedQuestionId } of await waiting.servedQuestions(SERVED_REMOVED_AT_ONCE)) {
          try {
            const userId = await userOf(ownerRef);
            if (userId === null) continue;
            await removeOne(Object.freeze({ ownerRef, userId }), savedQuestionId);
            removed += 1;
          } catch {
            deps.report("api.saved_question.remove_failed", savedQuestionId);
          }
        }
        return removed;
      }
    }),
    async keptReading(caller: SavedQuestionCaller, binding: SavedQuestionBinding, asked: Readonly<{ readLine: string; readingLevel: string; of?: StartKeptOf }>, only?: string):
      Promise<StartListsKept | null> {
      const { key } = deps;
      if (key === undefined) return null;
      const { of } = asked;
      let unsaid: StartListsKept | null = null;
      try {
        for (const id of await copiesOf(caller, only)) {
          const held = await openedDoc(caller, id).catch(() => null);
          const reading = held?.raw.reading;
          if (held === null || reading === undefined || reading.read_line !== asked.readLine || reading.reading_level !== asked.readingLevel) continue;
          if (of !== undefined && startTryRefOfCheck(key, binding.ownerScope, reading.check.ref) !== of.tryRef) continue;
          const boxHash = boxOfCopy(key, held.raw);
          if (of !== undefined && (boxHash === null ? unsaid !== null : boxHash !== of.boxHash)) continue;
          try {
            if (readingOf(key, binding, SavedQuestionDocSchema.parse(held.raw).reading) !== "READY") continue;
          } catch (error) {
            if (error instanceof SavedQuestionRefused) continue;
            throw error;
          }
          const angles = (reading.unfinished?.angles ?? []).map((angle): MapAngle => ({ angleId: angle.angle_id, kind: angle.kind, label: angle.label, focus: angle.focus }));
          const kept = Object.freeze({ checkRef: reading.check.ref, menu: reading.menu !== null, angles: angles.length === 0 ? null : angles,
            lists: reading.menu === null ? reading.late_lists : [], ended: reading.unfinished?.lists_ended ?? false,
            failed: reading.unfinished?.lists_failed ?? [], boxHash, begun: boxOfReading(key, reading) !== null });
          if (of === undefined || boxHash !== null) return kept;
          unsaid = kept;
        }
      } catch {
        deps.report("api.saved_question.kept_reading_failed");
      }
      return unsaid;
    },

    async stopped(now: Date, look: boolean): Promise<Readonly<{ due: readonly StoppedReading[]; waiting: boolean }>> {
      if (!marked && !look) return Object.freeze({ due: Object.freeze([]), waiting: false });
      // A mark made while the marks are read counts as one that may be there.
      marked = false;
      const due: StoppedReading[] = [];
      let waiting = false;
      try {
        for (const { id, ownerRef, at, tries, taken } of await keys.listUnfinished()) {
          const quiet = now.getTime() - at.getTime();
          if (quiet >= STOPPED_READING.withinMs) {
            await mark(id, null).catch(() => { markFailed(id); });
            continue;
          }
          if (taken) continue;
          waiting = true;
          if (quiet >= (tries === 0 ? STOPPED_READING.quietMs : STOPPED_READING.againMs)) due.push(Object.freeze({ id, ownerRef, tries }));
        }
      } catch (error) {
        marked = true;
        throw error;
      }
      if (waiting) marked = true;
      return Object.freeze({ due: Object.freeze(due), waiting });
    },

    async takeUp(caller: SavedQuestionCaller, binding: SavedQuestionBinding, id: string, now: Date): Promise<InterruptedReading | null> {
      const { key } = deps;
      if (key === undefined) return null;
      return oneAtATime(id, async (): Promise<InterruptedReading | null> => {
        const before = await keys.unfinished(id);
        // Another person's question is not touched, and its mark stays.
        if (before === null || before.taken || await keys.ownerRef(id).catch(() => null) !== caller.ownerRef) return null;
        const nothing = async (): Promise<null> => {
          await mark(id, null);
          return null;
        };
        const row = await store.read(caller.ownerRef, id);
        // Deleted, or about to be: no AI is asked for it any more. Undo leaves the reading to the person's own Next.
        if (row === null || row.content === null || await isLeaving(caller, id)) return nothing();
        // Its debate waits or has started, and a late answer marked it again: nothing more is asked for it.
        if (waiting !== undefined && (await waiting.questionsAway(caller.ownerRef)).has(id)) return nothing();
        // Written once as they are, sealed, so that a copy is only ever opened when what comes of it can be kept.
        let claimed: SavedQuestionWrite;
        try {
          await mark(id, before);
          claimed = await store.save(caller.ownerRef, id, row.revision, row.title, row.content);
        } catch {
          throw new SavedQuestionUnwritableError();
        }
        if (claimed.outcome !== "SAVED") return null;
        let held: Awaited<ReturnType<typeof openedDoc>>;
        try {
          held = await openedDoc(caller, id);
        } catch (error) {
          // A copy that does not open is not tried again and again.
          if (error instanceof SavedQuestionRefused) return nothing();
          throw error;
        }
        if (held === null || !toFinish(held.raw.reading)) return nothing();
        const { reading } = held.raw;
        // A copy of the release before does not say what its paths were asked for: the person's own Next goes on with it.
        const askedFor = reading.asked_for;
        if (askedFor === undefined) return nothing();
        const heardAt = Date.parse(reading.unfinished!.at);
        if (now.getTime() - heardAt < STOPPED_READING.quietMs) {
          // Unless another server has just taken it.
          if ((await keys.unfinished(id))?.taken === false) await mark(id, { ...before, at: new Date(heardAt) });
          return null;
        }
        const doc: SavedQuestionDoc = { ...held.raw, reading: { ...reading, unfinished: { ...reading.unfinished!, at: now.toISOString() } } };
        const parsed = SavedQuestionDocSchema.parse(doc);
        try {
          if (readingOf(key, binding, parsed.reading) !== "READY") return await nothing();
        } catch (error) {
          if (error instanceof SavedQuestionRefused) return nothing();
          throw error;
        }
        const own = await keyOf(caller, id);
        if (typeof own === "string") return nothing();
        let parts: ReturnType<typeof sealed>;
        try {
          parts = sealed(own, id, caller, doc, parsed);
        } finally {
          own.fill(0);
        }
        // Both are written before anything is asked: of two servers one takes it, and one that stops in the middle is not followed by another.
        if ((await store.save(caller.ownerRef, id, held.revision, parts.title, parts.content)).outcome !== "SAVED") return null;
        await mark(id, { at: now, tries: before.tries, taken: true });
        const original = reading.check.original_question_line;
        const choice = QuestionLanguageChoiceSchema.safeParse({ ...(held.raw.page as Readonly<{ try?: Readonly<{ choice?: object }> }>).try?.choice,
          ...(original === undefined ? {} : { original_question_line: original }) });
        return Object.freeze({ readLine: reading.read_line, readingLevel: reading.reading_level, choice: choice.success ? choice.data : null,
          checkRef: reading.check.ref, askedFor });
      });
    },

    async takenUp(reading: StoppedReading, how: "AGAIN" | "HELD" | "OVER", now: Date): Promise<void> {
      await oneAtATime(reading.id, async () => {
        // Its paths came, or it was deleted: there is no mark any more, and none is made.
        if (await keys.unfinished(reading.id) === null) return;
        const tries = reading.tries + (how === "HELD" ? 0 : 1);
        await mark(reading.id, how === "OVER" || tries >= STOPPED_READING.tries ? null : { at: now, tries, taken: false });
      }).catch(() => { markFailed(reading.id); });
    },

    async finish(caller: SavedQuestionCaller, binding: SavedQuestionBinding, finished: SavedQuestionFinished, only?: string): Promise<"KEPT" | "NOTHING"> {
      if (deps.key === undefined) return "NOTHING";
      let copies: readonly string[];
      try {
        copies = await copiesOf(caller, only);
      } catch {
        deps.report("api.saved_question.finish_failed");
        return "NOTHING";
      }
      // First the copies that are for these very answers, whichever is newer; only then those that do not say what they are for.
      const unsaid: string[] = [];
      for (const [ids, unsaidToo] of [[copies, false], [unsaid, true]] as const) {
        for (const id of ids) {
          // One copy that cannot be read never keeps another from being completed.
          try {
            for (let tries = 0; tries < FINISH_TRIES; tries += 1) {
              const outcome = await finishOne(deps.key, caller, binding, id, finished, unsaidToo);
              if (outcome === "KEPT") return "KEPT";
              if (outcome === "UNSAID") unsaid.push(id);
              if (outcome !== "AGAIN") break;
            }
          } catch {
            deps.report("api.saved_question.finish_failed", id);
          }
        }
      }
      return "NOTHING";
    },

    async list(caller: SavedQuestionCaller, gate: SavedQuestionGate): Promise<SavedQuestionList> {
      await bindingFor(gate);
      const questions: SavedQuestionList["questions"] = [];
      const leaving = new Set(await deps.deletions?.leaving(caller.ownerRef) ?? []);
      const rows = await store.list(caller.ownerRef, SAVED_QUESTION_LIMITS.kept);
      const away = rows.length === 0 || waiting === undefined ? new Set<string>() : await waiting.questionsAway(caller.ownerRef);
      for (const row of rows) {
        // Its debate waits, or has just started: it is not one of the questions not started.
        if (away.has(row.id) || leaving.has(row.id)) continue;
        const key = await keyOf(caller, row.id);
        if (key === "GONE") {
          await removeKeyless(caller, row.id);
          continue;
        }
        if (key === "UNAVAILABLE") return refused("SAVED_QUESTIONS_UNAVAILABLE");
        try {
          questions.push({ id: row.id, question: opened(key, row.title, "title", row.id, caller), saved_at: row.updatedAt.toISOString() });
        } finally {
          key.fill(0);
        }
      }
      return Object.freeze({ questions });
    },

    async create(caller: SavedQuestionCaller, body: unknown, gate: SavedQuestionGate): Promise<SavedQuestionWritten> {
      const { raw, parsed } = await admitted(body, gate, true);
      const id = newId();
      const key = generateDek();
      let written = false;
      try {
        await keys.store(id, caller, key);
        const parts = sealed(key, id, caller, raw, parsed);
        let outcome: Awaited<ReturnType<SavedQuestionStore["create"]>>;
        try {
          outcome = await store.create(caller.ownerRef, id, parts.title, parts.content);
        } catch (error) {
          // A row that landed before the answer was lost (or SAVED_QUESTION_ID_TAKEN on this person's own id) was created: its key stays.
          const landed = await store.read(caller.ownerRef, id).catch(() => null);
          if (landed === null) throw error;
          written = true;
          return Object.freeze({ id, revision: landed.revision });
        }
        if (outcome.outcome === "FULL") return refused("SAVED_QUESTIONS_FULL");
        if (outcome.outcome !== "CREATED") return refused("SAVED_QUESTIONS_UNAVAILABLE");
        written = true;
        return Object.freeze({ id, revision: outcome.revision });
      } finally {
        key.fill(0);
        // Step 11: a first save that wrote no row destroys the key it made, before answering.
        if (!written) {
          await keys.destroy(id).catch(() => { deps.report("api.saved_question.key_cleanup_failed", id); });
        }
      }
    },

    async save(caller: SavedQuestionCaller, id: string, body: unknown, gate: SavedQuestionGate): Promise<SavedQuestionWritten> {
      const { raw: sent, parsed: sentParsed, revision } = await admitted(body, gate, false);
      // A copy still open in another window writes nothing into a question whose Delete was pressed.
      if (await isLeaving(caller, id)) return refused("SAVED_QUESTION_GONE");
      const key = await keyOf(caller, id);
      if (key === "GONE") {
        await removeKeyless(caller, id);
        return refused("SAVED_QUESTION_GONE");
      }
      if (key === "UNAVAILABLE") return refused("SAVED_QUESTIONS_UNAVAILABLE");
      let parts: ReturnType<typeof sealed>;
      let reading: SavedQuestionDoc["reading"];
      try {
        const { raw, parsed } = await wholeOf(caller, id, revision, sent, sentParsed, gate);
        parts = sealed(key, id, caller, raw, parsed);
        reading = raw.reading;
      } finally {
        key.fill(0);
      }
      const outcome = await writtenWithMark(caller, id, revision, reading, parts);
      if (outcome.outcome === "SAVED") return Object.freeze({ id, revision: outcome.revision });
      if (outcome.outcome === "GONE") return refused("SAVED_QUESTION_GONE");
      if (outcome.outcome === "REVISION") return refused("SAVED_QUESTION_REVISION", outcome.revision);
      return refused("SAVED_QUESTIONS_UNAVAILABLE");
    },

    async read(caller: SavedQuestionCaller, id: string, gate: SavedQuestionGate): Promise<SavedQuestionRead | null> {
      const { key: stepKey, binding } = await bindingFor(gate);
      const row = await store.read(caller.ownerRef, id);
      if (row === null || row.content === null || await isLeaving(caller, id)) return null;
      const key = await keyOf(caller, id);
      if (key === "GONE") {
        await removeKeyless(caller, id);
        return null;
      }
      if (key === "UNAVAILABLE") return refused("SAVED_QUESTIONS_UNAVAILABLE");
      let text: string;
      try {
        text = opened(key, row.content, "content", id, caller);
      } finally {
        key.fill(0);
      }
      // Sent as stored, with the server's own part in the reading: the page checks it; a parse here only decides the state (a document of another shape needs a new reading).
      const doc = savedQuestionFromStore(JSON.parse(text));
      const parsed = SavedQuestionDocSchema.safeParse(doc);
      let state: SavedQuestionRead["state"] = "NEEDS_READING";
      if (parsed.success) {
        try {
          state = readingOf(stepKey, binding, parsed.data.reading) === "READY" ? "READY" : "NEEDS_READING";
        } catch (error) {
          if (!(error instanceof SavedQuestionRefused)) throw error;
        }
      }
      return Object.freeze({ id, revision: row.revision, saved_at: row.updatedAt.toISOString(), state, doc });
    },

    async removeSoon(caller: SavedQuestionCaller, id: string): Promise<void> {
      if (deps.deletions === undefined) return removeOne(caller, id);
      await deps.deletions.ask(caller.ownerRef, id, SAVED_QUESTION_DELETE_DEFAULTS.undoMs);
    },

    async keep(caller: SavedQuestionCaller, id: string): Promise<boolean> {
      return deps.deletions !== undefined && await deps.deletions.keep(caller.ownerRef, id) === "KEPT";
    },

    remove: removeOne
  });
}

/**
 * The data export's opener (ExportDecryptors.openSavedQuestion), over the same question-key store: the part opened with the question's
 * own key, under the export claim's { userId, ownerRef }, and the key zeroed (the user key is zeroed inside the store). null when the
 * key is gone (the question is deleted in effect, so it is left out); a key that is there but does not open throws, so the export fails.
 */
export function savedQuestionOpener(keys: Pick<SavedQuestionKeyStore, "exists" | "load">):
  (userId: string, ownerRef: string, id: string, column: "title" | "content", envelope: unknown) => Promise<string | null> {
  return async (userId, ownerRef, id, column, envelope) => {
    if (!await keys.exists(id)) return null;
    const key = await keys.load(id, { userId, ownerRef });
    let plain: Buffer | undefined;
    try {
      plain = decrypt(key, envelope as CryptoEnvelope, savedQuestionAad(column, id, ownerRef));
      return UTF8.decode(plain);
    } finally {
      plain?.fill(0);
      key.fill(0);
    }
  };
}
