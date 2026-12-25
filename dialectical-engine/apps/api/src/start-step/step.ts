import { createHash, randomBytes } from "node:crypto";
import {
  START_STEP_LIMITS, StartCombineResponseSchema, StartMenuSchema, crisisCheckTexts, purposeAnswerSentence, purposeLinesAskForResult, questionWithPurposeLines,
  type PurposeAnswer, type QuestionLanguageOffer, type SignedStartList, type SignedStartMenu, type StartCheckEvent,
  type StartCheckRequest, type StartCombineRequest, type StartCombineResponse, type StartFitRequest, type StartFitResponse, type StartListsEvent,
  type StartListsRequest, type StartMenu, type StartMergeRequest, type StartMergeResponse, type StartStepNoneReason
} from "@debateai/contract";
import type { FundingBasis, QuestionLanguage } from "@debateai/kernel";
import {
  START_CALL_SITES, START_STEP_TIMING, mapCombineStart, mapFitOwnPath, mapMergeStartLists, mapPlanStartAngles, mapRunStartLists, startCodeMenu, type MapCaller,
  type MapAngle, type MapCallOutcome, type MapCallRequest, type MapSeat, type StartClock, type StartPlanned, type StartStepTiming
} from "@debateai/map";
import type { PersonGateGoes, PreviewProviderTestConfig } from "@debateai/providers";
import { debateShapePlanKeyOf, debateShapeStartStepOf, policyWritesEndGame, type DebateShapePlanKey, type DebateShapePolicy } from "@debateai/register";
import { decideRoomSettingsAndPlan, type AskBilling } from "../ask-billing.js";
import { billOncePassed, type CheckBill, type CheckCharges } from "../check-charge.js";
import { answerForOutcome, withoutAlternative, type AskQuestionCheck } from "../question-check/ask-gate.js";
import { questionCheckFirstPart } from "../question-check/verdict.js";
import type { QuestionCheckOutcome } from "../question-check/contract.js";
import {
  QuestionLanguageChoiceNeeded, ownerScopeOf, type QuestionLanguageAsk, type QuestionLanguageLock, type QuestionLanguagePort
} from "../question-language/decider.js";
import { chargesOfOneAnswer, type AnswerCharges, type StartCharges } from "./charge.js";
import type { StartPassGates } from "./gates.js";
import { createStartBusyBook, startModelOfSeat, startSeatsFor, type StartBusyBook } from "./seats.js";
import {
  newStartTryRef, signStartCheck, signStartCombine, signStartList, signStartMenu, startBoxHashOf, startBoxHashOfRef, startCanonicalJson,
  startCheckJudgedAsPublicText, startDigTryRefOf, startMembersHash, startPickTextsHash, startPublicDigContextOf, startRefVersionOf, startTryRefOfCheck, verifyStartCheck, startTryRefOfId,
  verifyStartListsCheck, verifyStartMergeRequest, type StartCombineContext, type StartStepKey
} from "./signing.js";
import { preStartKindOfCallSite, type StartCallEnd, type StartTransport } from "./transport.js";

/**
 * V4 start step, Task 28 (spec 2026-11-03 §4.1; items ask-f7, ask-f9, read-f13; owner answers Q2 and Q8 of 4 Nov): THE STEP PORT AT
 * NEXT. The question check and the language decision moved from Start to Next, and run beside the angle planner; the lists start once
 * the check passes and the language is settled (so they are written in the right language, and nobody pays for lists on a question
 * that then changes), and stream to the page: the check, each seat's progress, the lists in by the cut, the cut, the late lists, and
 * exactly one `end`, last.
 *
 * Task 29 (spec §4.1, §6 items 3 and 4): THE STEP PORT ON STEP 2. The merge turns the signed lists into the signed menu, on Haiku: the
 * first raced with `mergeDeadlineMs` here (the map's merge has no clock of its own, and the preview never ends a call at its bound), so a
 * slow Haiku shows the first list alone; a late merge adds the lists that came after it. The combine writes one question for points put
 * together, the fit says which chosen path the person's own view fits inside; each is raced with its own deadline. A call the race gave up
 * on is never stopped: it runs on and counts (Calls item 8). Every reference is verified with the line read at Next compared and the
 * version not (owner answer Q8: a site update while the page is open never spoils them); each call runs on the active version's settings,
 * and a merge signs its menu with the version of the reading it belongs to. The same merge or combine from the same person within
 * `serverCacheTtlMs` gets the same answer back with no call, joined while it runs (ask-f9, answer Q2); an answer of none is not kept.
 *
 * Nothing is paid twice (spec §3; ask-f9). For `serverCacheTtlMs` (ten minutes) the same words from the same person get the same
 * reading back with no call and no charge: a second Next, a Try again, Back then Next with the same words, a reload then Next. A second
 * press while the first still runs joins it. A reading that answered nothing (`none`, any reason) is not kept, so Try again really
 * tries again. Leaving the page never stops the calls already started: they run on and count once (Calls item 8), and the next
 * press within the ten minutes gets what they wrote.
 *
 * What the person's press ("Show me the paths") started is carried to its end with the page closed too, for a question its account keeps: the lists are asked
 * for and put together by the step itself (putTogether). With no copy kept (the page closed before there was one, or the question was
 * deleted meanwhile) the calls already started finish and count, and nothing new starts.
 *
 * The kept question (StartKeeper): each answer an AI gives goes into the copy the account keeps of the question as it comes, and a reading
 * that starts takes from that copy what is already there: its planned angles and its lists are never asked for again, not after the ten
 * minutes, not after a restart of this process, not on another device; only what had not come is asked.
 *
 * Memory only, in this process: the books (the prepared words, the readings, the merges, the combines), each keyed by a hash under a
 * per-process key (32 random bytes, never logged), so a key can never be read back as words and never answers one person with another's
 * reading. A reading itself holds the question's words and whose they are while the step may still have to put its lists together: they go
 * as soon as its lists have ended and are together, and ten minutes after its end at the latest. No signed reference is ever a key (a ref's MAC has more than one spelling): a merge is keyed by what its references verified.
 * Nothing here logs the question, a list or a person: the timing lines carry a step, a time and a model.
 *
 * Intent first (plan 2026-12-21, Task 5): THE CHECK AT NEXT AS ITS OWN CALL. `check` runs the question check, the language decision and
 * an accepted rewrite's check and answers the signed check, exactly the lists stream's `check` event; it starts no planner and no list.
 * The check makes the prepared words and their try; the try rides in the signed check, for startTryRefOfCheck to read back.
 *
 * Intent first (Task 6; spec §6 part 2): THE LISTS ARE WRITTEN FROM THE BOX MATERIAL, on "Show me the paths". The lists are posted with the
 * signed check, the box line and every answer (ticked and assumed). They verify the check (the line read at Next compared) and run under its
 * language and its try, so they never ask the question check again and never mint a second try, even past the check's ten minutes; the
 * angle planner starts here, not at Next. The planner and every list writer read the box line plus the assumed answers
 * (`questionWithPurposeLines`, the answers said); every list is signed for the bare line, under the check's version, with the box material's
 * hash `b`, which keys the reading too: other answers are another reading, charged again.
 *
 * Task 6 fix round 1 (review finding 1, the controller's ruling): THE WRITERS READ ONLY TEXT THE QUESTION CHECK HAS PASSED. When the box
 * line or the answers add to the checked line, the lists check the composed text (`startComposedTextOf`) once per try and text, with the
 * same check as at Next, and read only its refusal: refused, the lists end as the check at Next ends (refused, end REFUSED); a check that
 * cannot answer, none CHECK_UNAVAILABLE; anything else, the lists go on with the person's own text. Finding 3: the planner's answer is kept
 * per person, try, plan, version, seat and text for the ten minutes, so another reading level asks no second planner.
 */
type NamedLanguage = QuestionLanguage;

/** Who reads and under what: the room's binding (Task 30's startStepBindingOf) and what funds the person now. */
export type StartStepContext = Readonly<{ ownerRef: string; ownerScope: string; funding: FundingBasis | null; planKey: DebateShapePlanKey;
  settingsVersion: number }>;
/**
 * `textGoesPublic`: the question will be public once it finishes (askTextGoesPublic, the rule Start reads too), so its line is judged
 * with the subjects kept for public text and its signed check says so.
 */
export type StartCheckInput = StartCheckRequest & StartStepContext & Readonly<{ country: string | null; textGoesPublic: boolean }>;
export type StartListsInput = StartListsRequest & StartStepContext & Readonly<{ country: string | null; textGoesPublic: boolean }>;
export type StartMergeInput = StartMergeRequest & StartStepContext;
export type StartCombineInput = StartCombineRequest & StartStepContext & Readonly<{
  digParent: Readonly<{ questionLine: string; language: NamedLanguage }> | null;
  /** On somebody else's public debate: the run behind its page, as the route's admission read it, and the gates its one call goes through. */
  publicDig?: Readonly<{ parentRunId: string; gates: StartPassGates }>;
}>;
export type StartFitInput = StartFitRequest & StartStepContext;
/** What a settings version gives the step: the shape row (its switch and list writers), the preview line-up and the language port. */
export type StartStepSettings = Readonly<{
  debateShapePolicy: DebateShapePolicy | null; previewConfig: PreviewProviderTestConfig | undefined; questionLanguage: QuestionLanguagePort | undefined;
}>;

/**
 * What the AIs of a reading have given so far: its check, the question box and the answers the person asked these paths for, the planned
 * angles, the lists, the numbers of those whose answer was paid and could not be used, whether every list writer has ended, or why there is
 * no list.
 */
export type StartListsSoFar = Readonly<{ checkRef: string; askedFor: Readonly<{ line: string; answers: readonly PurposeAnswer[] }>; angles: readonly MapAngle[]; lists: readonly SignedStartList[]; failed: readonly number[];
  ended: boolean; noneReason: StartStepNoneReason | null }>;
/**
 * The same as the account's copy of the question holds it. `boxHash`: the box material the paths in it were asked for (startBoxHashOf);
 * null: none were asked for yet. `begun`: something of that reading is in the copy, so its texts had passed their check.
 */
export type StartListsKept = Readonly<{ checkRef: string; menu: boolean; angles: readonly MapAngle[] | null; lists: readonly SignedStartList[];
  failed: readonly number[]; ended: boolean; boxHash: string | null; begun: boolean }>;

/** Which reading asks for its copy: its try, and the box material its paths are asked for (startBoxHashOf). */
export type StartKeptOf = Readonly<{ tryRef: string; boxHash: string }>;

/** The copy the account keeps of the question being read, as the step uses it. Nothing here ever fails a reading. */
export interface StartKeeper {
  /** What the copy of this very reading (these words, this level, its try and its answers) already holds, still valid on today's plan; null: no such copy. */
  kept(of: StartKeptOf): Promise<StartListsKept | null>;
  /** Each answer as it comes: everything given so far, told again whole. */
  lists(soFar: StartListsSoFar): void;
  /** The lists put together by the step itself. */
  menu(checkRef: string, menu: SignedStartMenu): void;
  /** Whether the person may still be asked for (active, consenting) and has room in the allowance, asked before a call the step makes itself. */
  mayAsk(): Promise<boolean>;
}

/**
 * DONE: its paths are there. UNREACHED: an AI could not be reached, and the reading waits for another try; whatever others gave is kept.
 * HELD: a call it needs was not sent, as its gate lets none of ours through now (gates.ts), or the person's own press took the reading over;
 * no try of it was used. NOT_NOW: nothing was
 * asked, for a reason that may pass (no room, the step off). LEFT: what is missing is for the person's own Next.
 */
export type StartResumed = "DONE" | "UNREACHED" | "HELD" | "NOT_NOW" | "LEFT";

export interface StartStepPort {
  readonly route: "PREVIEW" | "NONE";
  /** Task 5: the check at Next alone: the signed check, the language offer, the refusal or none, then one end; no planner, no list. */
  check(input: StartCheckInput, emit: (e: StartCheckEvent) => void, signal: AbortSignal): Promise<void>;
  /**
   * `join_only`: a page that came back. It hears a reading that still runs, or was just read, and starts none. As such a page asks no AI
   * itself, the step puts the lists together when one listens at the cut: that is the last step of the reading the person started.
   */
  lists(input: StartListsInput, emit: (e: StartListsEvent) => void, signal: AbortSignal, keeper?: StartKeeper): Promise<void>;
  /**
   * A reading that stopped goes on from the account's copy, with no page: resolved at its end, with how it went. Every call it makes goes
   * through `gates`, one at a time through each, so its lists come one after another. The reading has no time of its own: each list has as
   * long as its call takes, and they are put together once every one of them is in or its answer could not be used. The person's own press in
   * the middle of it takes it over (takeOver). Only a reading whose paths the person had asked for ("Show me the paths") is ever one of these.
   */
  resume(input: StartListsInput, keeper: StartKeeper, gates: StartPassGates): Promise<StartResumed>;
  /** The models a reading on this plan asks now, the one that puts the lists together among them; none: the step is off, or has no seat. */
  asks(binding: Pick<StartStepBinding, "planKey" | "settingsVersion">): Promise<readonly string[]>;
  /** The account just made its copy of the question this check is of: whatever its AIs gave before the copy was there goes into it. */
  copyMade(checkRef: string): void;
  /** `join_only`: the first merge of the same reading, whatever answers it was asked with, while it runs or is kept; it starts none. */
  merge(input: StartMergeInput, signal: AbortSignal): Promise<StartMergeResponse>;
  combine(input: StartCombineInput, signal: AbortSignal): Promise<StartCombineResponse>;
  fit(input: StartFitInput, signal: AbortSignal): Promise<StartFitResponse>;
}

/** ask-f9: the kept readings, oldest dropped first, at most this many and this many UTF-8 bytes of kept events in all. */
export const START_LISTS_REUSE = Object.freeze({ entries: 2_000, bytesMax: 33_554_432 });
/** The planner, check and language decision kept per person and words (the order's step 4), at most this many, oldest dropped first. */
const START_PREPARED = Object.freeze({ entries: 2_000 });

/**
 * The calls before Start go out only on the preview (spec §3 non-goals), and only where every call can be charged: a preview gate
 * AND the 0158 pre-Start charge writer. Never keyed on the deployment mode: the test site runs in hosted mode.
 */
export function startStepRouteOf(input: Readonly<{ previewGate: unknown; writerPresent: boolean }>): "PREVIEW" | "NONE" {
  return input.previewGate !== undefined && input.writerPresent ? "PREVIEW" : "NONE";
}

/** Who a call before Start is for and under what: the person, the plan their room is read for, the active settings version. */
export type StartStepBinding = Readonly<{ ownerScope: string; planKey: DebateShapePlanKey; settingsVersion: number }>;
/**
 * Task 30: THE ONE BINDING of a person's call before Start, and of POST /v1/asks's check of what Next signed (Task 36): the plan
 * the room is read for (the person's plan with billing on, the team plan for an internal grant, else the premium key), the same
 * decision and the same calls as the room read's own look at a person's plan, under the ACTIVE version. Null without a version
 * (no step, nothing is read). A call before Start verifies its references with the version not compared (Tasks 26b, 29).
 */
export async function startStepBindingOf(input: Readonly<{ ownerRef: string; askBilling: AskBilling | undefined; registerVersion: number | undefined }>):
  Promise<StartStepBinding | null> {
  if (input.registerVersion === undefined) return null;
  const decided = await decideRoomSettingsAndPlan({ plan_tier: "premium", composition_budget_tier: "low", depth_params: { depth: 1 } },
    input.ownerRef, input.askBilling);
  return Object.freeze({ ownerScope: ownerScopeOf({ kind: "server", ownerRef: input.ownerRef }),
    planKey: debateShapePlanKeyOf(decided.planId, decided.settings.plan_tier), settingsVersion: input.registerVersion });
}

type Decided = Readonly<{ kind: "LOCK"; lock: QuestionLanguageLock }> | Readonly<{ kind: "OFFER"; offer: QuestionLanguageOffer }>
  | Readonly<{ kind: "REFUSED" }>;
/**
 * Step 4: made at the first Next of these words; an offer and its re-post share the words' check. `checks`
 * holds each line's check once (the words', and an accepted rewrite's: wave-4 review); one that could not answer is forgotten. Task 57d
 * (owner, 6 Nov: "Random id"): `tryRef`, the reading's try, a random id minted with the prepared words; every check that shares them
 * shares it, and carries it (signing.ts). Task 6: the angle planner is no longer kept here; it starts in the lists call.
 */
type Prepared = { readonly at: number; readonly tryRef: string; readonly checks: Map<string, Promise<QuestionCheckOutcome | null>>;
  decided: Promise<Decided> | null };
/** Steps 1 to 3 passed: what the check and the lists run on. */
type SetUp = Readonly<{ transport: StartTransport; config: PreviewProviderTestConfig; language: QuestionLanguagePort; seats: readonly MapSeat[];
  planner: MapSeat; questionCheck: AskQuestionCheck; writesEndGame: boolean }>;
/** Step 4b: one reading's events, in order, from its first to its end, and who is listening while it runs. */
type Reading = { readonly key: string; readonly createdAt: number; firstAt: number | null; readonly events: StartListsEvent[]; bytes: number;
  answeredNone: boolean; ended: boolean; inBook: boolean;
  /** The server began it by itself (resume), and whether the person's own Next has taken it over since: nothing more is asked or told here. */
  readonly byServer: boolean; takenOver: boolean;
  readonly seats: readonly MapSeat[];
  /** The try its check carries, the box material its lists are written from (startBoxHashOf), and the key its planner's answer is kept under, once it is asked. */
  readonly tryRef: string; readonly boxHash: string; plan: string | null;
  readonly listeners: Set<Hearing>;
  /** The latest asker's way to the account's copy, and the angles once they are planned. */
  keeper: StartKeeper | null; angles: readonly MapAngle[];
  /** What was asked, for the step's own merge; null once that is over (release). */
  input: StartListsInput | null;
  readonly calls: Calls;
  /** The lists of it whose answer was paid and could not be used before this process read it. */
  failed: readonly number[];
  /** The step's own merge of it (putTogether), one at a time, and how the last one went. */
  own: Promise<unknown> | null; ownEnded: StartResumed | null;
  /** What the calls of a reading the server took up by itself go through; null for one a person asked for. */
  gates: StartPassGates | null };
/** Who is listening: the page that asked (PAGE, which asks for the merge itself), one that came back (JOINED), or the server alone. */
type Listener = "PAGE" | "JOINED" | "SERVER";
type Hearing = { readonly as: Listener; in: Reading; hear(event: StartListsEvent): void; stop(): void };
/**
 * How each call went, by its call site. HELD: not sent, or still waiting for its turn (gates.ts). RUNNING: sent, and not ended. IN: answered,
 * and it counted. FAILED: the same, and the answer could not be used. UNREACHED: no answer came and nothing was spent. `outcome`: of one
 * that was sent.
 */
type Call = { how: "HELD" | "RUNNING" | "IN" | "FAILED" | "UNREACHED"; outcome: Promise<MapCallOutcome<unknown>> | null };
type Calls = Map<string, Call>;
const anyCall = (calls: Calls, ...hows: readonly Call["how"][]): boolean => [...calls.values()].some((call) => hows.includes(call.how));
/** Nobody listens but the server itself. */
const alone = (reading: Reading): boolean => [...reading.listeners].every((one) => one.as === "SERVER");
/** A list is missing that is worth asking for later: it was held, or its AI could not be reached and nobody waits (or the server asked by itself). */
const waitsForLists = (reading: Reading): boolean => anyCall(reading.calls, "HELD")
  || (anyCall(reading.calls, "UNREACHED") && (reading.gates !== null || alone(reading)));
const listNoOf = (callSiteKey: string): number | null => preStartKindOfCallSite(callSiteKey) === "LIST" ? Number(callSiteKey.split(":").at(-1)) : null;
/** The lists that were paid and are not asked for again: their answer could not be used, or (at the end) has not come in the lists' time. */
const failedOf = (reading: Reading, atEnd = false): readonly number[] => [...new Set([...reading.failed, ...[...reading.calls].flatMap(([site, call]) =>
  call.how === "FAILED" || (atEnd && call.how === "RUNNING") ? listNoOf(site) ?? [] : [])])].sort((a, b) => a - b);
/** What a reading has given so far, from its events; null before its check passed. */
const givenOf = (reading: Reading): Readonly<{ checkRef: string; lists: readonly SignedStartList[] }> | null => {
  const checked = reading.events.find((event) => event.event === "check");
  return checked?.event !== "check" ? null : { checkRef: checked.data.check_ref,
    lists: Object.freeze(reading.events.flatMap((event) => event.event === "list" || event.event === "late_list" ? [event.data.list] : [])) };
};

/** A page that heard the cut asks for the merge at once; when none has asked by then it is gone, and the step puts the lists together. */
const PAGE_MERGES_WITHIN_MS = 5_000;

/**
 * The reading's own signal: a listener's abort never reaches the calls (Calls item 8). A new one each time: what waits on a signal is held by
 * it, the question's words with it, and one shared by every reading would hold them all for as long as this process runs.
 */
const runsOn = (): AbortSignal => new AbortController().signal;
/** A kept event is shared by every listener: frozen where it is made (each is a fresh object), so none can change another's. */
const frozen = <E extends StartListsEvent>(event: E): E => {
  Object.freeze(event.data);
  return Object.freeze(event);
};
const none = (reason: StartStepNoneReason): readonly StartCheckEvent[] => [frozen({ event: "none", data: { reason } }),
  frozen({ event: "end", data: { reason: "NONE" } })];

const L = START_STEP_LIMITS;
/** ask-f9: the merges and the combines kept, each book at most this many, oldest dropped first. */
const START_ANSWERS_KEPT = Object.freeze({ entries: 2_000 });
/** A merge's, a combine's or a fit's answer of none: never kept, so the next request asks again. */
const noneOf = (reason: StartStepNoneReason) => Object.freeze({ source: "NONE" as const, reason });
/** A kept answer is sent to everyone who asks for it: frozen all through (each is made fresh here), so none can change another's. */
function deepFrozen<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const member of Object.values(value)) deepFrozen(member);
    Object.freeze(value);
  }
  return value;
}
/** The combined question's two texts as the contract reads them (trimmed): what is signed is what Start reads back (wave-1 note). */
const COMBINED_WORDS = StartCombineResponseSchema.options[0].pick({ title: true, question: true });

/** The step switched on for this plan in these settings: its line-up and language port (the lists' step 1; every call before Start). */
function switchedOn(settings: StartStepSettings, planKey: DebateShapePlanKey):
  Readonly<{ policy: DebateShapePolicy; config: PreviewProviderTestConfig; language: QuestionLanguagePort }> | null {
  const { debateShapePolicy: policy, previewConfig: config, questionLanguage: language } = settings;
  if (policy === null || config === undefined || language === undefined || debateShapeStartStepOf(policy, planKey) === null) return null;
  return Object.freeze({ policy, config, language });
}
/** The merge's, the combine's and the fit's seat: Haiku wherever a target declares it, whatever the plan's line-up (startSeatsFor's rule). */
const haikuOf = (transport: StartTransport): MapSeat | null =>
  startSeatsFor({ roster: [], targetOf: transport.targetOf, count: 0, busy: new Set() }).haiku;
/** What the asker said, as the merge reads it: each answer as its sentence (as the question will say it), then what matters. */
const clarifyLinesOf = (clarify: StartMergeRequest["clarify"]): readonly string[] => Object.freeze([
  ...(clarify?.answers ?? []).map(purposeAnswerSentence), ...(clarify?.matters === undefined ? [] : [clarify.matters])]);
type MergeVerified = ReturnType<typeof verifyStartMergeRequest>;

/**
 * Task 6 fix round 1: the text the lists check when the writers read more than the line checked at Next: the line, the box as it stands,
 * each answer's sentence (its question as the page sent it, and the answer) and each typed answer's brief, each once, a blank line apart.
 * With a box that is the line and no answer it is the line itself (trimmed), and no further check runs.
 */
export function startComposedTextOf(input: Readonly<{ question_line: string; box_line: string; said: Readonly<{ answers: readonly PurposeAnswer[] }> }>):
  string {
  const parts = [input.question_line.trim()];
  for (const text of [input.box_line, ...input.said.answers.flatMap((answer) => [purposeAnswerSentence(answer),
    ...(answer.brief === undefined ? [] : [answer.brief])])]) {
    const said = text.trim();
    if (said.length > 0 && !parts.includes(said)) parts.push(said);
  }
  return parts.join("\n\n");
}
/** A kept answer of the composed text's check or of the planner, from when it was asked. */
type KeptFor<T> = Readonly<{ at: number; answer: Promise<T> }>;
/** A merge the step asks for itself: how its call ended, whether an AI that cannot be reached is waited for (nobody listens), and its gates. */
type OwnMerge = Readonly<{ calls: Calls; waits(): boolean; gates: StartPassGates | null }>;
/**
 * How a call goes through its gate when the gate's own count is asked first: one the server makes by itself, or a stranger's press on a public
 * debate. `saysWhenItLeft`: the guard on its way (person-gates.ts) asks `wanted` too, and says when the call really goes.
 */
type Through = Readonly<{ gates: StartPassGates; queue: boolean; keepsOthersMs?: number; saysWhenItLeft?: true; wanted(): boolean }>;
const HELD_CALL = Object.freeze({ kind: "STOPPED" as const, code: "START_STEP_CALL_HELD" });
/** A merge or a combine kept or running under its key: `settledAt` null while it runs (it is joined), else since its answer. */
type Kept<T> = { settledAt: number | null; readonly answer: Promise<T> };

export function createStartStep(deps: Readonly<{
  route: "PREVIEW" | "NONE"; key: StartStepKey; settingsFor(version: number): Promise<StartStepSettings>;
  questionCheck: AskQuestionCheck | undefined; transport: StartTransport | null; charges: StartCharges; busy?: StartBusyBook;
  /** Counts the two checks on the person's quota (../check-charge.ts). Absent: they are the site's own cost. */
  checkCharges?: CheckCharges;
  clock?: StartClock & Readonly<{ date(): Date }>; timing?: Partial<StartStepTiming>; report(line: Readonly<Record<string, string | number>>): void;
  newMenuId?: () => string;
}>): StartStepPort {
  const processKey = randomBytes(32);
  const timing: StartStepTiming = Object.freeze({ ...START_STEP_TIMING, ...deps.timing });
  const clock = deps.clock;
  const now = (): number => clock === undefined ? Date.now() : clock.now();
  const withClock: Readonly<{ clock?: StartClock }> = clock === undefined ? {} : { clock };
  const busy = deps.busy ?? createStartBusyBook({ now });
  const keyOf = (parts: readonly string[]): string => {
    const hash = createHash("sha256").update(processKey);
    for (const part of parts) hash.update("\0").update(part, "utf8");
    return hash.digest("base64url");
  };
  // The ledger's wave-1 note: a hook that throws (a logger down) never touches the stream or a call.
  const tell = (line: Readonly<Record<string, string | number>>): void => {
    try {
      deps.report(line);
    } catch {
      // the report never changes the reading
    }
  };
  const timed = (step: "STARTED" | "CHECKED" | "SEAT_IN" | "CUT" | "REUSED" | "MERGED" | "LATE_MERGED", startedAt: number, model?: string): void => {
    tell({ event: "api.start_step.timing", step, ms: Math.max(0, now() - startedAt), ...(model === undefined ? {} : { model }) });
  };
  const callEnded = (end: StartCallEnd): void => {
    tell({ event: "api.start_step.call", call_site: end.callSiteKey, model: end.model, outcome: end.outcome, ms: end.ms });
  };
  /**
   * Each call charged to this person (the first asker of a kept answer), through its kind's seam; a call's end is one code line. Task 57c:
   * each charge names the try it was made for (signing.ts), so Start gives it to its debate and a failed debate gives it back (0165).
   */
  const callerOf = (transport: StartTransport, config: PreviewProviderTestConfig, who: StartStepContext, tryRef: string | null, calls?: Calls, through?: Through,
    answer?: AnswerCharges): MapCaller => {
    const { ownerRef, funding } = who;
    const callerWith = (onPaid: () => void, goes?: PersonGateGoes): MapCaller => transport.callerFor({ config, busy, onCallEnd: callEnded,
      ...(through === undefined ? {} : { once: true }), ...(goes === undefined ? {} : { goes }),
      seamFor: (kind, target) => {
        const seam = deps.charges.seamFor({ ownerRef, funding, kind, target, tryRef });
        return calls === undefined && answer === undefined ? seam : Object.freeze({ ...seam, recordCall: (observed: Parameters<typeof seam.recordCall>[0]) => {
          onPaid();
          return answer === undefined ? seam.recordCall(observed)
            : answer.take({ onThePerson: async () => { await seam.recordCall(observed); }, onTheSite: async () => { await seam.recordForSite(observed); } });
        } });
      } });
    if (calls === undefined) return callerWith(() => undefined);
    const counted = <T>(request: MapCallRequest<T>, goes?: PersonGateGoes): Promise<Readonly<{ value: MapCallOutcome<T>; answered: boolean }>> => {
      const mine: Call = { how: "RUNNING", outcome: null };
      calls.set(request.callSiteKey, mine);
      const sent = (async () => {
        let paid = false;
        let usable = false;
        try {
          const value = await callerWith(() => { paid = true; }, goes).call(request);
          usable = value.kind === "OK";
          return { value, answered: paid || usable };
        } finally {
          mine.how = usable ? "IN" : paid ? "FAILED" : "UNREACHED";
        }
      })();
      mine.outcome = sent.then(({ value }) => value, (): MapCallOutcome<T> => ({ kind: "FAILED", code: "START_STEP_CALL_THREW" }));
      return sent;
    };
    return Object.freeze({ async call<T>(request: MapCallRequest<T>): Promise<MapCallOutcome<T>> {
      if (through === undefined) return (await counted(request)).value;
      const { gates, ...how } = through;
      calls.set(request.callSiteKey, { how: "HELD", outcome: null });
      const asked = await gates.call(startModelOfSeat(request.seat.aiRef), { ...how,
        send: (left) => counted(request, how.saysWhenItLeft === true ? { wanted: how.wanted, left } : undefined) });
      return asked === "HELD" ? HELD_CALL : asked.value;
    } });
  };
  /** The person's own reading over the calls of the one it took over: a call the server had sent is waited for, and sent again only when it reached nobody. */
  const goingOn = (caller: MapCaller, theirs: Calls, mine: Calls): MapCaller => Object.freeze({ async call<T>(request: MapCallRequest<T>): Promise<MapCallOutcome<T>> {
    const sent = theirs.get(request.callSiteKey);
    if (sent === undefined || sent.outcome === null) return caller.call(request);
    mine.set(request.callSiteKey, sent);
    // The same call in every way: the same reading's angles, dealt to the same seats.
    const value = await sent.outcome as MapCallOutcome<T>;
    return sent.how === "UNREACHED" ? caller.call(request) : value;
  } });
  const newMenuId = deps.newMenuId ?? ((): string => randomBytes(16).toString("base64url"));

  // Task 29: the step's own clock for the deadlines of step 2 (the map's merge, combine and fit have none; wave-3 note a).
  const sleep = (ms: number, signal: AbortSignal): Promise<void> => clock !== undefined ? clock.sleep(ms, signal) : new Promise<void>((resolve) => {
    if (signal.aborted) { resolve(); return; }
    const done = (): void => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
    const timer = setTimeout(done, Math.max(0, ms));
    signal.addEventListener("abort", done, { once: true });
  });
  /**
   * A signal that aborts `ms` from now, unless stopped first: the map then stops waiting; the call it asked runs on and counts. While
   * `nobodyWaits`, it does not abort, and is asked again as long after.
   */
  const deadlineAfter = (ms: number, nobodyWaits: () => boolean = () => false): Readonly<{ signal: AbortSignal; stop(): void }> => {
    const deadline = new AbortController();
    const over = new AbortController();
    const wait = (): void => { void sleep(ms, over.signal).then(() => {
      if (over.signal.aborted) return;
      if (nobodyWaits()) wait();
      else deadline.abort();
    }); };
    wait();
    return Object.freeze({ signal: deadline.signal, stop: () => { over.abort(); } });
  };
  /** `work` raced with `ms`: its answer, or DEADLINE (the work is never stopped: it runs on and counts, Calls item 8). */
  const within = async <T>(ms: number, work: Promise<T>): Promise<T | "DEADLINE"> => {
    const over = new AbortController();
    try {
      return await Promise.race([work, sleep(ms, over.signal).then(() => "DEADLINE" as const)]);
    } finally {
      over.abort();
    }
  };

  const merges = new Map<string, Kept<StartMergeResponse>>();
  /** The first merge of each reading (firstMergeKeyOf): the one a page asked for, and the one the step made itself (putTogether). */
  const firstMerges = new Map<string, Kept<StartMergeResponse>>();
  const ownMerges = new Map<string, Kept<StartMergeResponse>>();
  /** The step's own merges a page has asked for, and waits for now. */
  const awaited = new Set<string>();
  const firstMergeKeyOf = (input: Readonly<{ ownerScope: string; planKey: string; question_line: string; reading_level: string }>, checkRef: string,
    boxHash: string | null): string | null => {
    const tryRef = startTryRefOfCheck(deps.key, input.ownerScope, checkRef);
    return tryRef === null ? null : keyOf([input.ownerScope, input.planKey, input.question_line, input.reading_level, tryRef, boxHash ?? "-"]);
  };
  const combines = new Map<string, Kept<StartCombineResponse>>();
  /** The answer kept or running under `key`; every answer kept `serverCacheTtlMs` since it came is forgotten first. */
  const keptIn = <T>(answers: Map<string, Kept<T>>, key: string): Promise<T> | null => {
    const at = now();
    for (const [name, entry] of answers) if (entry.settledAt !== null && at - entry.settledAt >= timing.serverCacheTtlMs) answers.delete(name);
    return answers.get(key)?.answer ?? null;
  };
  /** A new answer under `key`, joined while it runs; at its end one of none is dropped, any other kept. It never rejects. */
  const keep = <T extends Readonly<{ source: string }>>(answers: Map<string, Kept<T>>, key: string, answer: Promise<T>): Promise<T> => {
    const entry: Kept<T> = { settledAt: null, answer };
    answers.set(key, entry);
    while (answers.size > START_ANSWERS_KEPT.entries) answers.delete(answers.keys().next().value!);
    void answer.then((value) => {
      if (answers.get(key) !== entry) return;
      if (value.source === "NONE") answers.delete(key);
      else entry.settledAt = now();
    });
    return answer;
  };
  /** Every call on step 2, once its references verified: the step switched on for the plan on the ACTIVE version (answer Q8), the record up. */
  const readyFor = async (who: StartStepContext): Promise<Readonly<{ config: PreviewProviderTestConfig }> | "OFF" | "RECORD_DOWN"> => {
    const on = switchedOn(await deps.settingsFor(who.settingsVersion), who.planKey);
    if (on === null) return "OFF";
    return deps.charges.recordDown() ? "RECORD_DOWN" : on;
  };

  /**
   * One merge. The first, raced with `mergeDeadlineMs`: past it (or with no Haiku, or a failed call) the map gives the first list's code
   * menu, and a merged menu the contract refuses is a failed merge too (the other lists stay with the page for its late merge, Task 71).
   * A late one, raced with `lateMergeDeadlineMs`: past it none DEADLINE; the menu so far back unchanged, or a menu the contract refuses,
   * none UNREADABLE. Only a menu the contract accepts is signed and sent, as it parsed (what Start reads back), with the reading's version.
   * One the step makes itself is waited for as long as nobody waits for it, so that an answer that is paid is used.
   */
  const mergeOnce = async (input: StartMergeInput, verified: MergeVerified, caller: MapCaller, seat: MapSeat | null, nobodyWaits?: () => boolean): Promise<StartMergeResponse> => {
    const startedAt = now();
    const { lock, lists, prior, readingVersion, boxHash } = verified;
    const language = Object.freeze({ code: lock.language.code, name: lock.language.name });
    const menuId = prior?.menu_id ?? newMenuId();
    const deadline = deadlineAfter(prior === null ? timing.mergeDeadlineMs : timing.lateMergeDeadlineMs, nobodyWaits);
    let made: Awaited<ReturnType<typeof mapMergeStartLists>>;
    try {
      made = await mapMergeStartLists({ questionLine: input.question_line, languageName: language.name, languageTag: language.code,
        readingLevel: input.reading_level, clarifyLines: clarifyLinesOf(input.clarify), lists, prior, seat, caller, menuId, signal: deadline.signal });
    } finally {
      deadline.stop();
    }
    const signed = (menu: StartMenu, source: "AI" | "CODE"): StartMergeResponse => deepFrozen({ source, menu: { menu,
      ref: signStartMenu(deps.key, { ownerScope: input.ownerScope, questionLine: input.question_line, planKey: input.planKey, settingsVersion: readingVersion,
        menu, boxHash }) } });
    if (prior === null) {
      const merged = StartMenuSchema.safeParse(made.menu);
      const menu = merged.success ? merged : StartMenuSchema.safeParse(startCodeMenu(lists[0]!, { menuId, language }));
      if (!menu.success) return noneOf("UNREADABLE");
      timed("MERGED", startedAt);
      return signed(menu.data, merged.success ? made.source : "CODE");
    }
    // A late menu that came is used even when the deadline passed in the same moment; with none, the deadline says why.
    if (made.menu.revision === prior.revision) return noneOf(deadline.signal.aborted ? "DEADLINE" : "UNREADABLE");
    const late = StartMenuSchema.safeParse(made.menu);
    if (!late.success) return noneOf("UNREADABLE");
    timed("LATE_MERGED", startedAt);
    return signed(late.data, made.source);
  };
  /**
   * One combined question, raced with `combineDeadlineMs`; signed as the contract reads it, so the page's echo at Start verifies. A call its
   * vendor answers after that time, when the person was told that no AI wrote the words, does not count on them (chargesOfOneAnswer).
   */
  const combineOnce = async (input: StartCombineInput, main: Readonly<{ questionLine: string; language: NamedLanguage }>, context: StartCombineContext,
    membersHash: string, callerKeeping: (charges: AnswerCharges) => MapCaller, seat: MapSeat | null): Promise<StartCombineResponse> => {
    if (seat === null) return noneOf("TRANSPORT");
    const charges = chargesOfOneAnswer(() => { tell({ event: "api.start_step.late_call_not_counted", kind: "COMBINE" }); });
    let timeRanOut = false;
    const written = await within(timing.combineDeadlineMs, mapCombineStart({ mainQuestion: main.questionLine, languageName: main.language.name,
      languageTag: main.language.code, readingLevel: input.reading_level,
      members: input.members.map((member) => ({ title: member.title, question: member.question })), seat, caller: callerKeeping(charges) }))
      .then((came) => { timeRanOut = came === "DEADLINE"; return came; }).finally(() => charges.given(timeRanOut));
    if (written === "DEADLINE") return noneOf("DEADLINE");
    const words = written === null ? null : COMBINED_WORDS.safeParse(written);
    if (words === null || !words.success) return noneOf("UNREADABLE");
    const { title, question } = words.data;
    return deepFrozen({ source: "AI" as const, title, question,
      combine_ref: signStartCombine(deps.key, { ownerScope: input.ownerScope, context, membersHash, title, question, pickTextsHash: startPickTextsHash(input.members),
        ...(context.kind === "MENU" ? { questionLine: main.questionLine } : {}) }) });
  };

  /**
   * The same for a dig on somebody else's public debate: one call, sent only when its gate, asked first, lets it through, and never sent
   * again by itself. Waiting for its turn, here and at the guard on its way, counts in the deadline, and once that has passed nothing is sent
   * any more, for nobody would see the answer. A call that was held back answers none TRANSPORT, is not charged, and keeps nobody waiting.
   */
  const combineThroughGate = async (input: StartCombineInput, main: Readonly<{ questionLine: string; language: NamedLanguage }>, context: StartCombineContext,
    membersHash: string, transport: StartTransport, config: PreviewProviderTestConfig, tryRef: string | null): Promise<StartCombineResponse> => {
    if (input.publicDig === undefined) return noneOf("NOT_ASKED");
    const calls: Calls = new Map();
    let over = false;
    const { gates } = input.publicDig;
    try {
      const answer = await combineOnce(input, main, context, membersHash, (charges) => callerOf(transport, config, input, tryRef, calls,
        { gates, queue: true, keepsOthersMs: timing.combineDeadlineMs, saysWhenItLeft: true, wanted: () => !over }, charges), haikuOf(transport));
      return answer.source === "NONE" && answer.reason === "UNREADABLE" && anyCall(calls, "HELD", "UNREACHED") ? noneOf("TRANSPORT") : answer;
    } catch {
      return noneOf("TRANSPORT");
    } finally {
      over = true;
    }
  };

  const prepared = new Map<string, Prepared>();
  /** Fix round 1: the composed texts' checks, per person, try, way of judging and text; one that could not answer is forgotten. */
  const composedChecks = new Map<string, KeptFor<QuestionCheckOutcome | null>>();
  /** Fix round 1 (finding 3): the planner's answers, per person, try, plan, version, seat and text; a fallback is forgotten. */
  const plans = new Map<string, KeptFor<StartPlanned>>();
  const keptFor = <T>(answers: Map<string, KeptFor<T>>, key: string, ask: () => Promise<T>, forget: (answer: T) => boolean): Promise<T> => {
    const known = answers.get(key);
    if (known !== undefined) return known.answer;
    const entry: KeptFor<T> = Object.freeze({ at: now(), answer: ask() });
    answers.set(key, entry);
    while (answers.size > START_PREPARED.entries) answers.delete(answers.keys().next().value!);
    void entry.answer.then((answer) => { if (forget(answer) && answers.get(key) === entry) answers.delete(key); });
    return entry.answer;
  };
  const book = new Map<string, Reading>();
  let bookBytes = 0;
  const unbook = (reading: Reading): void => {
    if (!reading.inBook) return;
    reading.inBook = false;
    book.delete(reading.key);
    bookBytes -= reading.bytes;
  };
  const oldestOut = (): void => {
    const oldest = book.values().next().value;
    if (oldest !== undefined) unbook(oldest);
  };
  /** Kept `serverCacheTtlMs` from its first event (a reading with none yet, from its start); one the server makes by itself, also until its end. */
  const live = (reading: Reading, at: number): boolean => (reading.byServer && !reading.ended) || at - (reading.firstAt ?? reading.createdAt) < timing.serverCacheTtlMs;
  const prune = (at: number): void => {
    for (const reading of [...book.values()]) if (!live(reading, at)) unbook(reading);
    for (const [key, entry] of prepared) if (at - entry.at >= timing.serverCacheTtlMs) prepared.delete(key);
    for (const answers of [composedChecks, plans] as const) {
      for (const [key, entry] of answers) if (at - entry.at >= timing.serverCacheTtlMs) answers.delete(key);
    }
  };

  /** The question's words and whose they are go from memory once the step has nothing more to do with them. */
  const release = (reading: Reading): void => {
    reading.input = null;
    reading.keeper = null;
  };
  /** Its lists have all ended and are put together, by the page or by the step itself. */
  const releaseWhenDone = (reading: Reading): void => {
    if (!reading.ended || reading.input === null) return;
    const checked = reading.events.find((event) => event.event === "check");
    const first = checked?.event === "check" ? firstMergeKeyOf(reading.input, checked.data.check_ref, reading.boxHash) : null;
    if (first !== null && (firstMerges.get(first)?.settledAt ?? null) !== null) release(reading);
  };

  /**
   * Everything a reading's AIs have given so far, to the account's copy. Not before the check has passed, and never a reason that is no
   * answer. Lists that wait for a later try (waitsForLists) are not told as ended.
   */
  const tellKeeper = (reading: Reading, atEnd: boolean): void => {
    const { keeper, input } = reading;
    if (keeper === null || input === null) return;
    const ended = atEnd && !waitsForLists(reading);
    const given = givenOf(reading);
    const missing = reading.events.find((event) => event.event === "none");
    const noneReason = missing?.event === "none" ? missing.data.reason : null;
    if (given === null || (noneReason === "NOT_ASKED" && atEnd)) return;
    try {
      keeper.lists(Object.freeze({ ...given, askedFor: Object.freeze({ line: input.box_line, answers: input.said.answers }), angles: reading.angles, failed: failedOf(reading, atEnd), ended, noneReason: ended ? noneReason : null }));
    } catch {
      // Keeping it is the route's; the reading goes on either way.
    }
  };
  /**
   * The lists in by the cut put together by the step itself, once per reading, with the answers the person asked for these paths with (what
   * the page's own request for this step sends); only while the account keeps the question for these same answers, may be asked for with
   * nobody there, and has room in its allowance. The answers are the person's words, so they
   * are read for crisis words as the page's own request for this step is. With nobody listening, an AI that could not be reached is waited
   * for instead of the code's own menu: nothing is kept, and `again` (a reading taken up again) may ask once more. It never throws.
   */
  const putTogether = (reading: Reading, again = false): void => {
    const { keeper, input, calls, gates } = reading;
    const checked = reading.events.find((event) => event.event === "check");
    if (keeper === null || input === null || checked?.event !== "check") return;
    const checkRef = checked.data.check_ref;
    const lists = reading.events.flatMap((event) => event.event === "list" ? [event.data.list] : []);
    const first = firstMergeKeyOf(input, checkRef, reading.boxHash);
    if (first === null || lists.length === 0 || keptIn(firstMerges, first) !== null) return;
    if (reading.own !== null && !(again && (reading.ownEnded === "UNREACHED" || reading.ownEnded === "HELD" || reading.ownEnded === "NOT_NOW"))) return;
    // No AI could be reached just now: not one more is tried, and the lists wait for the others. The server's own pass waits for each of them.
    if (gates === null ? alone(reading) && anyCall(calls, "UNREACHED") && !anyCall(calls, "IN", "FAILED") : waitsForLists(reading)) return;
    reading.ownEnded = null;
    reading.own = keep(ownMerges, first, (async (): Promise<StartMergeResponse> => {
      const nothing = (how: StartResumed): StartMergeResponse => {
        reading.ownEnded = how;
        return noneOf("NOT_ASKED");
      };
      const copy = await keeper.kept(reading);
      if (copy === null || (copy.boxHash !== null && copy.boxHash !== reading.boxHash)) return nothing("LEFT");
      if (copy.menu) return nothing("DONE");
      const { answers } = input.said;
      if (crisisCheckTexts([input.question_line, input.box_line,
        ...answers.flatMap((given) => [given.question, given.answer, ...(given.brief === undefined ? [] : [given.brief])])])) return nothing("LEFT");
      if (!await keeper.mayAsk()) return nothing("NOT_NOW");
      const { ownerRef, ownerScope, planKey, settingsVersion, funding, question_line, reading_level } = input;
      const merging: Calls = new Map();
      const asked = await mergeOf({ ownerRef, ownerScope, planKey, settingsVersion, funding, question_line, reading_level, check_ref: checkRef, lists,
        ...(answers.length === 0 ? {} : { clarify: { answers: [...answers] } }) }, { calls: merging, waits: () => alone(reading) && !awaited.has(first), gates });
      const answer = typeof asked === "function" ? await asked() : asked;
      reading.ownEnded = answer.source !== "NONE" ? "DONE" : anyCall(merging, "UNREACHED") ? "UNREACHED" : anyCall(merging, "HELD") ? "HELD"
        : anyCall(merging, "IN", "FAILED") ? "LEFT" : "NOT_NOW";
      if (answer.source !== "NONE") keeper.menu(checkRef, answer.menu);
      return answer;
    })().catch(() => {
      reading.ownEnded = "LEFT";
      return noneOf("TRANSPORT");
    }));
  };

  /** One event of a reading: kept in order, sent to everyone listening; its end drops a reading that answered none. */
  const publish = (reading: Reading, event: StartListsEvent): void => {
    if (reading.ended) return;
    const kept = frozen(event);
    reading.events.push(kept);
    reading.firstAt ??= now();
    const bytes = Buffer.byteLength(JSON.stringify(kept), "utf8");
    reading.bytes += bytes;
    if (reading.inBook) {
      bookBytes += bytes;
      while (bookBytes > START_LISTS_REUSE.bytesMax && book.size > 0) oldestOut();
    }
    if (kept.event === "none") reading.answeredNone = true;
    if (kept.event === "list" || kept.event === "late_list" || kept.event === "end") tellKeeper(reading, kept.event === "end");
    if (kept.event === "cut" && reading.keeper !== null) {
      // Before a page that came back is told the cut, so that its question about the merge finds one.
      if ([...reading.listeners].some((one) => one.as === "PAGE")) void sleep(PAGE_MERGES_WITHIN_MS, runsOn()).then(() => { putTogether(reading); });
      else putTogether(reading);
    }
    for (const one of [...reading.listeners]) one.hear(kept);
    if (kept.event === "end") {
      reading.ended = true;
      if (reading.answeredNone) unbook(reading);
      releaseWhenDone(reading);
      setTimeout(() => { unbook(reading); release(reading); }, timing.serverCacheTtlMs).unref?.();
    }
  };
  /**
   * A listener of a reading: what it holds at once, then the rest as it comes, until its end or the listener's abort. A listener whose
   * `emit` throws is the route's failure: it stops listening and its call rejects with it; the reading runs on for the others.
   */
  const listen = async (reading: Reading, emit: (event: StartListsEvent) => void, signal: AbortSignal, as: Listener): Promise<void> => {
    if (signal.aborted) return;
    // A page that came back after the cut: the page that heard it may have gone before it asked for the merge.
    if (as !== "PAGE" && reading.events.some((event) => event.event === "cut")) putTogether(reading, as === "SERVER");
    // The check and each list once, also when the reading is taken over and tells them again.
    const heard = new Set<number>();
    const tellOnce = (event: StartListsEvent): void => {
      const no = event.event === "check" ? 0 : event.event === "list" || event.event === "late_list" ? event.data.list.list.list_no : null;
      if (no !== null && heard.has(no)) return;
      if (no !== null) heard.add(no);
      emit(event);
    };
    for (const event of reading.events) tellOnce(event);
    if (reading.ended) return;
    await new Promise<void>((resolve, reject) => {
      const stop = (): void => {
        hearing.in.listeners.delete(hearing);
        signal.removeEventListener("abort", stop);
        resolve();
      };
      const hearing: Hearing = { as, in: reading, stop, hear: (event) => {
        if (signal.aborted) return;
        try {
          tellOnce(event);
        } catch (failure) {
          stop();
          reject(failure instanceof Error ? failure : new Error(String(failure)));
          return;
        }
        if (event.event === "end") stop();
      } };
      reading.listeners.add(hearing);
      signal.addEventListener("abort", stop, { once: true });
    });
  };
  /**
   * The person's own press ("Show me the paths"), for a reading the server makes by itself and has not all of: the person's goes on from what this one has, at once and
   * with every call it still needs beside the others. Here nothing more is asked or told; a call already sent is the person's to wait for
   * (goingOn), and one that had not been sent is theirs to send. A page that came back meanwhile hears the person's from now on.
   */
  const takeOver = (theirs: Reading): StartListsKept | null => {
    const given = givenOf(theirs);
    unbook(theirs);
    theirs.takenOver = true;
    theirs.ended = true;
    release(theirs);
    if (theirs.calls.get(START_CALL_SITES.angles)?.how === "HELD" && theirs.plan !== null) plans.delete(theirs.plan);
    for (const one of [...theirs.listeners]) if (one.as === "SERVER") one.stop();
    return given === null ? null : Object.freeze({ ...given, menu: false, angles: theirs.angles.length === 0 ? null : theirs.angles, failed: failedOf(theirs),
      ended: false, boxHash: theirs.boxHash, begun: true });
  };

  /** The language step: a lock, the offer to answer (an `end LANGUAGE_CHOICE`), or a refused choice. It never throws. */
  const decide = async (language: QuestionLanguagePort, input: StartCheckInput, bill: CheckBill | undefined): Promise<Decided> => {
    const ask: QuestionLanguageAsk = { question_line: input.question_line,
      ...(input.site_language === undefined ? {} : { site_language: input.site_language }),
      ...(input.question_language_choice === undefined ? {} : { question_language_choice: input.question_language_choice }) };
    try {
      // The route lets only signed-in people with recorded consent this far (Task 30), so the fast check is allowed.
      return Object.freeze({ kind: "LOCK", lock: await language.decide({ ask, ownerScope: input.ownerScope, fastCheckAllowed: true,
        ...(bill === undefined ? {} : { bill }) }) });
    } catch (error) {
      return error instanceof QuestionLanguageChoiceNeeded ? Object.freeze({ kind: "OFFER", offer: error.offer }) : Object.freeze({ kind: "REFUSED" });
    }
  };
  /**
   * The question check; one that throws cannot answer (null), as one that answers UNAVAILABLE. `textGoesPublic`: the question will be
   * public, so the same one call is also given the subjects judged only for public text; every other line is judged exactly as before.
   * `bill`: the quota of the person who asked, on which its calls count once the line has passed.
   */
  const check = async (questionCheck: AskQuestionCheck, line: string, textGoesPublic: boolean, bill: CheckBill | undefined): Promise<QuestionCheckOutcome | null> => {
    try {
      const ask = { ...(textGoesPublic ? { textGoesPublic: true } : {}), ...(bill === undefined ? {} : { bill }) };
      return Object.keys(ask).length === 0 ? await questionCheck.check(line) : await questionCheck.check(line, ask);
    } catch {
      return null;
    }
  };

  /**
   * What a reading takes from the account's copy: null when there is none, when its paths are already there, when it is of other answers
   * (another box material, so written for something else), or when its check does not stand for this request (another try or version, another
   * way of judging the words): the lists are then written anew. A copy that holds something of a reading holds it from after its texts
   * had passed their check (tellKeeper), so they are not checked again.
   */
  const readFromOf = (input: StartListsInput, kept: StartListsKept | null, of: Readonly<{ tryRef: string; readingVersion: number; boxHash: string }>):
    StartListsKept | null => {
    if (kept === null || kept.menu || !kept.begun || kept.boxHash !== of.boxHash) return null;
    if (input.textGoesPublic && !startCheckJudgedAsPublicText(deps.key, kept.checkRef)) return null;
    if (startTryRefOfCheck(deps.key, input.ownerScope, kept.checkRef) !== of.tryRef || startRefVersionOf(deps.key, kept.checkRef) !== of.readingVersion) return null;
    // Lists with no angles beside them are of a copy kept before the angles were: no other list can join them.
    return kept.angles === null && kept.lists.length > 0 ? { ...kept, ended: true } : kept;
  };

  /** The seats of a plan's reading now, busy models left out. */
  const seatsOf = ({ policy, config }: NonNullable<ReturnType<typeof switchedOn>>, planKey: DebateShapePlanKey, transport: StartTransport) =>
    startSeatsFor({ roster: planKey === "free" ? config.free_model_ids : config.premium_model_ids, targetOf: transport.targetOf,
      count: policy.plans[planKey].mapAIs, busy: busy.busy() });

  /**
   * Steps 1 to 3, the same for the check and the lists: the step switched on for this plan (else OFF), the record up (never spend
   * unrecorded), the plan's list seats in the speed order with the planner first (Haiku where the plan's line-up has it), and a question
   * check (Task 28 ruling: with none nothing can pass it, so nothing is asked). GONE: the page left while the settings were read.
   */
  const setUp = async (input: StartCheckInput, signal: AbortSignal): Promise<SetUp | StartStepNoneReason | "GONE"> => {
    const transport = deps.transport;
    if (deps.route === "NONE" || transport === null) return "OFF";
    const settings = await deps.settingsFor(input.settingsVersion);
    if (signal.aborted) return "GONE";
    const on = switchedOn(settings, input.planKey);
    if (on === null) return "OFF";
    const { policy, config, language } = on;
    if (deps.charges.recordDown()) return "RECORD_DOWN";
    const { seats } = seatsOf(on, input.planKey, transport);
    const planner = seats[0];
    if (planner === undefined) return "NO_LISTS";
    const questionCheck = deps.questionCheck;
    if (questionCheck === undefined) return "CHECK_UNAVAILABLE";
    return Object.freeze({ transport, config, language, seats, planner, questionCheck, writesEndGame: policyWritesEndGame(policy) });
  };

  /**
   * Step 4: the person's words as they typed them (an accepted rewrite's original), so an offer and its re-post share one check and one
   * try; made afresh past the ten minutes, with the try of the question the page named, or a new random one for a page that named none.
   */
  const preparedFor = (input: StartCheckInput, at: number): Readonly<{ words: string; entry: Prepared }> => {
    const words = input.question_language_choice?.original_question_line ?? input.question_line;
    const preparedKey = keyOf([input.ownerScope, words]);
    let ready = prepared.get(preparedKey);
    if (ready === undefined || at - ready.at >= timing.serverCacheTtlMs) {
      prepared.delete(preparedKey);
      const tryRef = input.before_start_id === undefined ? newStartTryRef() : startTryRefOfId(deps.key, { ownerScope: input.ownerScope, id: input.before_start_id });
      ready = { at, tryRef, checks: new Map(), decided: null };
      prepared.set(preparedKey, ready);
      while (prepared.size > START_PREPARED.entries) prepared.delete(prepared.keys().next().value!);
    }
    return Object.freeze({ words, entry: ready });
  };

  /**
   * THE CHECK, steps 5 to 7, of the check call: the words' check, the language, an accepted rewrite's check, then the signed check,
   * published. False when it ended the call (refused, an offer, none: its last events published), true once the check is sent.
   */
  const checked = async (entry: Prepared, words: string, run: Readonly<{ input: StartCheckInput; seats: readonly MapSeat[];
    questionCheck: AskQuestionCheck; language: QuestionLanguagePort }>, publish: (event: StartCheckEvent) => void, startedAt: number):
    Promise<boolean> => {
    const { input, seats } = run;
    // A question that will be public is judged with the subjects for public text too. A line's check is kept per the way it was judged
    // (the judgement's kind and the line, as two members, so no line can spell another's key), so a plan that changed never reuses
    // the other.
    const textGoesPublic = input.textGoesPublic;
    // Both checks count on the person's quota, for the question's own try; a question that did not pass counts for neither.
    const bill = deps.checkCharges?.billFor({ ownerRef: input.ownerRef, funding: input.funding, tryRef: entry.tryRef });
    const checkKeyOf = (line: string): string => keyOf([textGoesPublic ? "PUBLIC_TEXT" : "PRIVATE", line]);
    const checkedOnce = (line: string): Promise<QuestionCheckOutcome | null> => {
      const key = checkKeyOf(line);
      const known = entry.checks.get(key);
      if (known !== undefined) return known;
      const asked = check(run.questionCheck, line, textGoesPublic, bill);
      entry.checks.set(key, asked);
      return asked;
    };
    /** A line's check: null when it passed, else the reading's last events. One that could not answer is forgotten, so Try again checks again. */
    const refusalOf = async (line: string): Promise<readonly StartCheckEvent[] | null> => {
      const asked = checkedOnce(line);
      const outcome = await asked;
      if (outcome === null || outcome.outcome === "UNAVAILABLE") {
        const key = checkKeyOf(line);
        if (entry.checks.get(key) === asked) entry.checks.delete(key);
        return none("CHECK_UNAVAILABLE");
      }
      if (outcome.outcome === "PASS") return null;
      // The judge's offered wording is for the text's first part: the question box holds the whole line only when it is one part.
      const shown = questionCheckFirstPart(line) === line.trim() ? outcome : withoutAlternative(outcome);
      return [{ event: "refused", data: { status: 422, body: answerForOutcome(shown, input.country)!.body } }, { event: "end", data: { reason: "REFUSED" } }];
    };
    const passed = checkedOnce(words).then((outcome) => outcome?.outcome === "PASS");
    const languageBill = bill === undefined ? undefined : billOncePassed(bill, passed);
    const decided = input.question_language_choice === undefined ? entry.decided ?? (entry.decided = decide(run.language, input, languageBill))
      : decide(run.language, input, languageBill);

    // Step 5: the check first.
    const refusedWords = await refusalOf(words);
    if (refusedWords !== null) {
      for (const event of refusedWords) publish(event);
      return false;
    }
    // Step 6: the language. The lists wait for the person's choice when a rewrite is offered.
    const decision = await decided;
    if (decision.kind === "OFFER") {
      publish({ event: "language_offer", data: { offer: decision.offer } });
      publish({ event: "end", data: { reason: "LANGUAGE_CHOICE" } });
      return false;
    }
    if (decision.kind === "REFUSED") {
      for (const event of none("NOT_ASKED")) publish(event);
      return false;
    }
    // Step 6b (wave-4 review): the line the lists are written on and the check is signed for has passed the check. After an accepted
    // rewrite that is the rewrite too, asked once its choice verified: R22 checks the re-post's line at POST /v1/asks, and Start checks a
    // line unchanged since Next no more (Task 36), so without this no check would ever read it.
    if (input.question_line !== words) {
      const refusedLine = await refusalOf(input.question_line);
      if (refusedLine !== null) {
        for (const event of refusedLine) publish(event);
        return false;
      }
    }
    // Step 7: the check the lists are written under, signed for this line, plan and version (the lock less its original, Task 26), with
    // the reading's try (Task 57d).
    const lock = decision.lock;
    publish({ event: "check", data: { check_ref: signStartCheck(deps.key, { ownerScope: input.ownerScope, questionLine: input.question_line,
      planKey: input.planKey, settingsVersion: input.settingsVersion, lock, originalQuestionLine: lock.originalQuestionLine, tryRef: entry.tryRef,
      judgedAsPublicText: textGoesPublic }), language: { code: lock.language.code, name: lock.language.name }, seats: seats.length } });
    timed("CHECKED", startedAt);
    return true;
  };

  /**
   * Everyone has gone and the account keeps no copy of the question this reading is for (none, or one that was since asked for other
   * answers): the calls already started finish and count, and nothing new starts. With a copy kept, what the person asked for is carried on.
   */
  const leftForGood = async (reading: Reading): Promise<boolean> => {
    if (!alone(reading)) return false;
    const kept = await reading.keeper?.kept(reading).catch(() => null) ?? null;
    return alone(reading) && (kept === null || (kept.boxHash !== null && kept.boxHash !== reading.boxHash));
  };

  /**
   * A new reading's run, from its first event to its end. Anything unforeseen ends it `none TRANSPORT`, so it always ends once. Task 57d:
   * `caller` charges each call to the try the posted check carries (Task 6: whether or not the check's prepared words are still kept).
   * `from`: the lists were asked for before, for the same answers, and the account keeps how far they came: only the AIs that had not
   * answered are asked.
   */
  const read = async (reading: Reading, run: Readonly<{ input: StartListsInput; from: StartListsKept | null; seats: readonly MapSeat[]; planner: MapSeat;
    caller: MapCaller; lock: QuestionLanguageLock;
    binding: Readonly<{ ownerScope: string; questionLine: string; planKey: DebateShapePlanKey; settingsVersion: number }>;
    tryRef: string; questionCheck: AskQuestionCheck; writesEndGame: boolean }>): Promise<void> => {
    const { input, from, seats, planner, caller, lock, binding, tryRef } = run;
    const { boxHash } = reading;
    const startedAt = now();
    timed("STARTED", startedAt);
    // Fix round 1: what the writers will read, past the line the check at Next passed, is checked first (once per try and text), with
    // the same check, judged the same way; only its refusal is read. Nothing else is asked before it passes.
    const composed = startComposedTextOf(input);
    if (from === null && composed !== input.question_line.trim()) {
      const judged = input.textGoesPublic ? "PUBLIC_TEXT" : "PRIVATE";
      const outcome = await keptFor(composedChecks, keyOf([input.ownerScope, tryRef, judged, composed]),
        () => check(run.questionCheck, composed, input.textGoesPublic, deps.checkCharges?.billFor({ ownerRef: input.ownerRef, funding: input.funding, tryRef })), (answer) => answer === null || answer.outcome === "UNAVAILABLE");
      if (outcome === null || outcome.outcome === "UNAVAILABLE") {
        for (const event of none("CHECK_UNAVAILABLE")) publish(reading, event);
        return;
      }
      if (outcome.outcome !== "PASS") {
        // The judge's offered wording is for the composed text, which no box holds: left out (the check's rule for a line of more parts).
        publish(reading, { event: "refused", data: { status: 422, body: answerForOutcome(withoutAlternative(outcome), input.country)!.body } });
        publish(reading, { event: "end", data: { reason: "REFUSED" } });
        return;
      }
    }
    // Follow-up (re-review of fix round 1): everyone gone while the check ran (Calls item 8) and no copy kept: nothing new starts, not even
    // the planner. The reading ends none, so it is not kept; the check's answer is (it passed), so the same press again asks no check.
    if (await leftForGood(reading)) {
      for (const event of none("NOT_ASKED")) publish(reading, event);
      return;
    }
    // The check the lists are written under, as the page posted it, with the seats of this call (the page shows them, not the check's).
    publish(reading, { event: "check", data: { check_ref: input.check, language: { code: lock.language.code, name: lock.language.name },
      seats: seats.length } });
    // Task 6: what the planner and every list writer read: the box as it stands (the question and the ticked answers' sentences), then
    // each assumed answer's sentence the box does not already say.
    const questionLine = questionWithPurposeLines(input.box_line, { answers: input.said.answers.filter((answer) => answer.assumed === true) },
      { answersSaid: true });
    // The planner reads under today's directive (Task 23), here in the lists call (Task 6); its answer kept for the ten minutes per
    // person, try, plan, version, seat and text (fix round 1, finding 3), so another reading level asks no second planner. A fallback
    // (no answer in time, a failed call) is not kept: the next reading asks again. What the copy's lists were written from is not planned
    // again, also when the copy holds the lists without the plan itself (then no list is asked for either).
    const before = from === null ? null : from.angles ?? (from.lists.length === 0 ? null : from.lists.flatMap((one) => one.list.angles)
      .map((angle): MapAngle => Object.freeze({ angleId: angle.angle_id, kind: angle.kind, label: angle.label, focus: angle.label })));
    const planKey = keyOf([input.ownerScope, tryRef, input.planKey, String(binding.settingsVersion), planner.aiRef, questionLine]);
    reading.plan = planKey;
    reading.failed = from?.failed ?? [];
    tellKeeper(reading, false);
    const asked = before !== null ? Promise.resolve<StartPlanned>(Object.freeze({ angles: before, fallback: false, calls: Object.freeze([]) }))
      : keptFor(plans, planKey, () => mapPlanStartAngles({ questionLine, planner, caller, ...withClock, signal: runsOn() }), (answer) => answer.fallback);
    // The decision record of 3 Nov and Calls item 8 (wave-4 review): when everyone has gone before the lists start (Back to new words,
    // the page closed while the planner reads) and the account keeps no copy, the calls already started finish and count, and nothing new
    // starts. The reading ends none, so it is not kept.
    const planned = await asked;
    if (reading.takenOver) return;
    if (planned.fallback && alone(reading) && anyCall(reading.calls, "UNREACHED", "HELD") && !anyCall(reading.calls, "IN", "FAILED")) {
      // The first AI could not be reached (or not asked) and nobody waits: the plan is asked for again later, and no list is written from the fixed angles.
      for (const event of none("NOT_ASKED")) publish(reading, event);
      return;
    }
    reading.angles = planned.angles;
    tellKeeper(reading, false);
    if (await leftForGood(reading)) {
      for (const event of none("NOT_ASKED")) publish(reading, event);
      return;
    }
    // Step 8: the lists, streamed, those the account's copy already holds first, each other one from its AI. The planner's record is the
    // run's own (result.calls); nothing here records it again. In STREAM a run with no list tells its cut (0) at its return: no cut frame is
    // ever sent before `none NO_LISTS`.
    // Intent first (parts 1 and 2 joined): the list writers of a question whose answers ask for a thing (the outcome question's answer
    // marked `result`) are asked with the result wording, start.list.result.v1; read from every answer posted, ticked and assumed, as the
    // purpose lines Start stores hold them. No such answer: today's start.list.v1, packet for packet. The planner has no result wording.
    // The box hash `b` keys the reading and holds each answer's mark, so another outcome answer is another reading. Final review B-I1:
    // only under a settings version that writes end games (register `policyWritesEndGame`); under any other the debate is no result
    // debate, so its lists are asked as today.
    let failedTold = reading.failed.length;
    const result = await mapRunStartLists({ questionLine, languageName: lock.language.name, languageTag: lock.language.code,
      readingLevel: input.reading_level, result: run.writesEndGame && purposeLinesAskForResult({ answers: input.said.answers }), seats, planner, caller, ...withClock,
      signal: runsOn(), cut: reading.gates === null ? "STREAM" : "WAIT_ALL", planned: asked,
      ...(from === null ? {} : { have: { lists: from.lists.map((one) => one.list), ended: from.ended, failed: from.failed } }), capped: !reading.byServer,
      onSeatDone: (answered, of) => {
        publish(reading, { event: "progress", data: { answered, of } });
        const failed = failedOf(reading).length;
        if (failed > failedTold) tellKeeper(reading, false);
        failedTold = failed;
      },
      onList: (list, late) => {
        const signed = from?.lists.find((one) => one.list.list_no === list.list_no)
          ?? Object.freeze({ list, ref: signStartList(deps.key, { ...binding, list, boxHash }) });
        publish(reading, late ? { event: "late_list", data: { list: signed } } : { event: "list", data: { list: signed } });
        timed("SEAT_IN", startedAt, startModelOfSeat(seats[list.list_no - 1]?.aiRef ?? ""));
      },
      onCut: (listsIn) => {
        if (listsIn === 0) return;
        publish(reading, { event: "cut", data: { lists_in: listsIn } });
        timed("CUT", startedAt);
      } });
    if (result.lists.length + result.late.length === 0) for (const event of none("NO_LISTS")) publish(reading, event);
    else publish(reading, { event: "end", data: { reason: "DONE" } });
  };

  /** A merge asked now: kept under its own request, and a first one also as its reading's. */
  const mergeAsked = (input: StartMergeInput, verified: MergeVerified, key: string, config: PreviewProviderTestConfig, transport: StartTransport,
    own: OwnMerge | undefined): Promise<StartMergeResponse> => {
    // Two at once with the same request: the second one joins the first.
    const already = keptIn(merges, key);
    if (already !== null) return already;
    const through: Through | undefined = own === undefined || own.gates === null ? undefined : { gates: own.gates, queue: false, wanted: () => true };
    const answer = keep(merges, key, mergeOnce(input, verified, callerOf(transport, config, input, startTryRefOfCheck(deps.key, input.ownerScope, input.check_ref), own?.calls, through),
      haikuOf(transport), own?.waits).then((made) => made.source === "CODE" && own !== undefined && (anyCall(own.calls, "HELD") || (anyCall(own.calls, "UNREACHED") && own.waits()))
      ? noneOf("TRANSPORT") : made)
      .catch(() => noneOf("TRANSPORT")));
    const first = verified.prior === null ? firstMergeKeyOf(input, input.check_ref, verified.boxHash) : null;
    if (first !== null) {
      void keep(firstMerges, first, answer);
      // `keep` has marked it settled by then; the reading it is of has nothing more to do.
      void answer.then((made) => { if (made.source !== "NONE") for (const reading of [...book.values()]) releaseWhenDone(reading); });
    }
    return answer;
  };
  /** A merge's request, checked: its references verified, the step on. Its answer when it is kept or running, or how to ask for it. */
  const mergeOf = async (input: StartMergeInput, own?: OwnMerge): Promise<StartMergeResponse | (() => Promise<StartMergeResponse>)> => {
    const transport = deps.transport;
    if (deps.route === "NONE" || transport === null) return noneOf("OFF");
    // The line read at Next is compared, the version is not (answer Q8); every list and the menu so far are of the check's reading.
    const verified = verifyStartMergeRequest(deps.key, { ownerScope: input.ownerScope, questionLine: input.question_line, planKey: input.planKey,
      request: input });
    const ready = await readyFor(input);
    if (typeof ready === "string") return noneOf(ready);
    if (verified.prior !== null && verified.prior.revision >= L.menuRevisionsMax) return noneOf("NO_LISTS");
    // ask-f9: the same request from the same person, keyed by what its references verified, never by how they are spelled (wave-3 note b).
    const key = keyOf([input.ownerScope, startCanonicalJson({ question_line: input.question_line, reading_level: input.reading_level,
      clarify: input.clarify ?? null, check: { lock: verified.lock, version: verified.readingVersion }, lists: verified.lists, prior: verified.prior,
      box: verified.boxHash })]);
    return keptIn(merges, key) ?? (() => mergeAsked(input, verified, key, ready.config, transport, own));
  };

  /** The lists of a request, or of a reading the server takes up again by itself: the same reading either way. */
  const listsFor = async (input: StartListsInput, emit: (event: StartListsEvent) => void, signal: AbortSignal, keeper: StartKeeper | undefined, as: Listener,
    gates: StartPassGates | null = null): Promise<Reading | void> => {
    if (signal.aborted) return;
    const answer = (events: readonly StartListsEvent[]): void => { for (const event of events) emit(event); };
    // Task 6: the posted check first (a failure throws its TypedDomainError before anything is read or asked, so the route answers 400 or
    // 409 before its stream opens): the line read at Next compared, the version not; its lock, its try and its version.
    const { lock, tryRef, readingVersion } = verifyStartListsCheck(deps.key, { ownerScope: input.ownerScope, questionLine: input.question_line,
      planKey: input.planKey, ref: input.check });
    // Steps 1 to 3: the step on for this plan, the record up, the seats and the planner.
    const ready = await setUp(input, signal);
    if (ready === "GONE") return;
    if (typeof ready === "string") return answer(none(ready));
    const { transport, config, seats, planner, questionCheck, writesEndGame } = ready;
    // Step 4b: the reading book. This line under this check (its language, its try and its version, as they verified, never as the
    // reference is spelled), with this box material, from this person, on this plan, version, level and way of judging, read once.
    const boxHash = startBoxHashOf(input.box_line, input.said.answers);
    const at = now();
    prune(at);
    const key = keyOf([input.ownerScope, input.planKey, String(input.settingsVersion), input.reading_level,
      input.textGoesPublic ? "PUBLIC_TEXT" : "PRIVATE", startCanonicalJson({ lock, try: tryRef, version: readingVersion }), input.question_line,
      boxHash]);
    const kept = book.get(key);
    const theirs = kept !== undefined && as === "PAGE" && kept.byServer && !kept.ended ? kept : null;
    if (kept !== undefined && theirs === null) {
      timed("REUSED", now());
      if (keeper !== undefined && kept.input !== null) kept.keeper = keeper;
      if (as === "SERVER") kept.gates = gates;
      await listen(kept, emit, signal, as);
      return kept;
    }
    if (as === "JOINED") return answer(none("NOT_ASKED"));
    // Task 57c: every call of the reading is charged to the try the check carries (Task 57d: a random id).
    const calls: Calls = new Map();
    const through: Through | undefined = gates === null ? undefined : { gates, queue: true, wanted: () => !reading.ended };
    const mine = callerOf(transport, config, input, tryRef, calls, through);
    const reading: Reading = { key, tryRef, boxHash, createdAt: at, firstAt: null, events: [], bytes: 0, answeredNone: false, ended: false, inBook: true, byServer: as === "SERVER",
      takenOver: false, seats: theirs?.seats ?? seats, plan: null, listeners: new Set(), keeper: keeper ?? null, angles: [], input, calls, failed: [], own: null,
      ownEnded: null, gates };
    const soFar = theirs === null ? null : takeOver(theirs);
    for (const one of theirs?.listeners ?? []) {
      one.in = reading;
      reading.listeners.add(one);
    }
    book.set(key, reading);
    while (book.size > START_LISTS_REUSE.entries) oldestOut();
    const listening = listen(reading, emit, signal, as);
    // Every list is signed for the line read at Next under the check's version (so it merges with the check), with the box material's b.
    const binding = Object.freeze({ ownerScope: input.ownerScope, questionLine: input.question_line, planKey: input.planKey,
      settingsVersion: readingVersion });
    void (async () => {
      const of = { tryRef, readingVersion, boxHash };
      const from = soFar !== null ? readFromOf(input, soFar, of) : keeper === undefined ? null : readFromOf(input, await keeper.kept(of).catch(() => null), of);
      if (reading.takenOver) return;
      let caller = mine;
      if (theirs !== null && soFar !== null && from !== null) {
        // The calls of the reading this one goes on from (takeOver).
        caller = goingOn(mine, theirs.calls, calls);
        const plan = theirs.calls.get(START_CALL_SITES.angles);
        if (plan !== undefined && plan.how !== "HELD") calls.set(START_CALL_SITES.angles, plan);
      }
      if (from === null && as === "SERVER") {
        for (const event of none("NOT_ASKED")) publish(reading, event);
        return;
      }
      await read(reading, { input, from, seats: reading.seats, planner: reading.seats[0] ?? planner, caller, lock, binding, tryRef, questionCheck, writesEndGame });
    })().catch(() => {
      for (const event of none("TRANSPORT")) publish(reading, event);
    });
    await listening;
    return reading;
  };

  const port: StartStepPort = {
    route: deps.route,
    // Task 5: the check alone, sent to this caller as it comes (the page gone: it runs on and is kept for the same words; nothing new
    // starts). An `emit` that throws is the route's failure and rejects the call; anything else unforeseen ends it none TRANSPORT.
    async check(input, emit, signal) {
      if (signal.aborted) return;
      let emitFailed = false;
      const send = (event: StartCheckEvent): void => {
        if (signal.aborted) return;
        try {
          emit(event);
        } catch (failure) {
          emitFailed = true;
          throw failure;
        }
      };
      const ready = await setUp(input, signal);
      if (ready === "GONE") return;
      if (typeof ready === "string") {
        for (const event of none(ready)) send(event);
        return;
      }
      const startedAt = now();
      timed("STARTED", startedAt);
      prune(startedAt);
      const { words, entry } = preparedFor(input, startedAt);
      try {
        const passed = await checked(entry, words, { input, seats: ready.seats, questionCheck: ready.questionCheck, language: ready.language },
          send, startedAt);
        if (passed) send({ event: "end", data: { reason: "DONE" } });
      } catch (failure) {
        if (emitFailed) throw failure;
        for (const event of none("TRANSPORT")) send(event);
      }
    },

    async lists(input, emit, signal, keeper) {
      await listsFor(input, emit, signal, keeper, input.join_only === true ? "JOINED" : "PAGE");
    },
    async resume(input, keeper, gates) {
      const reading = await listsFor(input, () => undefined, runsOn(), keeper, "SERVER", gates);
      if (reading === undefined) return "NOT_NOW";
      if (reading.takenOver) return "HELD";
      // An AI may have answered after the others could not be reached at the cut.
      if (reading.own === null) putTogether(reading);
      await reading.own;
      if (reading.ownEnded === "DONE" || (reading.ownEnded === null && reading.input === null)) return "DONE";
      // What is missing is asked for from the account's copy the next time, never told again from here as if this were all of it.
      unbook(reading);
      const how = reading.ownEnded ?? (waitsForLists(reading) ? "HELD" : "LEFT");
      return how === "HELD" && anyCall(reading.calls, "UNREACHED") ? "UNREACHED" : how;
    },
    async asks({ planKey, settingsVersion }) {
      const { transport } = deps;
      if (deps.route === "NONE" || transport === null) return [];
      const on = switchedOn(await deps.settingsFor(settingsVersion), planKey);
      if (on === null || deps.charges.recordDown()) return [];
      const { seats, haiku } = seatsOf(on, planKey, transport);
      return seats.length === 0 || haiku === null ? [] : [...new Set([...seats, haiku].map((seat) => startModelOfSeat(seat.aiRef)))];
    },
    copyMade(checkRef) {
      // Lists written again for other answers are of the same check: the copy is for the ones the person asked for last.
      const reading = [...book.values()].findLast((one) => one.events.some((event) => event.event === "check" && event.data.check_ref === checkRef));
      if (reading !== undefined) tellKeeper(reading, reading.ended);
    },

    // Task 29. Each of the three: off as the lists are; its references verified first (a failure throws its TypedDomainError, before
    // any settings are read or anything is asked, so Task 30 answers 400 or 409 before its stream opens); then the active version's
    // settings and the record. A page already gone when it asks gets none NOT_ASKED and nothing new starts (Calls item 8); a page that
    // goes while its call runs is not raced: the answer comes within its deadline, is kept, and the route writes nothing.
    async merge(input, signal) {
      const asked = await mergeOf(input);
      if (typeof asked !== "function") return asked;
      // The lists the step put together itself (putTogether) are that reading's one first merge, also for a page that asks now.
      const first = input.prior_menu === undefined ? firstMergeKeyOf(input, input.check_ref, startBoxHashOfRef(deps.key, input.lists[0]!.ref)) : null;
      const own = first === null ? null : keptIn(ownMerges, first);
      if (first !== null && own !== null) awaited.add(first);
      const made = own === null ? null : await own;
      if (first !== null) awaited.delete(first);
      if (made !== null && made.source !== "NONE") return made;
      if (input.join_only === true) return (first === null ? null : keptIn(firstMerges, first)) ?? noneOf("NOT_ASKED");
      return signal.aborted ? noneOf("NOT_ASKED") : asked();
    },

    async combine(input, signal) {
      const transport = deps.transport;
      if (deps.route === "NONE" || transport === null) return noneOf("OFF");
      // On the menu: the check verified as a merge's is (a combine carries no original); over a dig's picks: its parent, as the route read it.
      const asked = input.context;
      let main: Readonly<{ questionLine: string; language: NamedLanguage }>;
      let context: StartCombineContext;
      const digRunId = asked.kind === "DIG" ? asked.parent_run_id : input.publicDig?.parentRunId;
      if (asked.kind === "MENU") {
        const lock = verifyStartCheck(deps.key, { ownerScope: input.ownerScope, questionLine: asked.question_line, planKey: input.planKey,
          settingsVersion: null, ref: asked.check_ref, originalQuestionLine: undefined });
        main = { questionLine: asked.question_line, language: lock.language };
        context = { kind: "MENU", menuId: asked.menu_id };
      } else {
        if (input.digParent === null || digRunId === undefined) return noneOf("NOT_ASKED");
        main = input.digParent;
        context = asked.kind === "DIG" ? { kind: "DIG", parentRunId: digRunId }
          : startPublicDigContextOf(deps.key, { ownerScope: input.ownerScope, parentRunId: digRunId });
      }
      const ready = await readyFor(input);
      if (typeof ready === "string") return noneOf(ready);
      // The same points in any order, where they were put together, from the same person: one call.
      const membersHash = startMembersHash(input.members);
      const key = keyOf([input.ownerScope, startCanonicalJson(context), membersHash]);
      const kept = keptIn(combines, key);
      if (kept !== null) return kept;
      if (signal.aborted) return noneOf("NOT_ASKED");
      // On the menu, the reading's try, which its check carries; over a dig's picks, its box's, else the dig's of its parent.
      const tryRef = asked.kind === "MENU" ? startTryRefOfCheck(deps.key, input.ownerScope, asked.check_ref)
        : asked.before_start_id !== undefined ? startTryRefOfId(deps.key, { ownerScope: input.ownerScope, id: asked.before_start_id })
        : startDigTryRefOf(deps.key, { ownerScope: input.ownerScope, parentRunId: digRunId! });
      if (asked.kind === "PUBLIC_DIG") return keep(combines, key, combineThroughGate(input, main, context, membersHash, transport, ready.config, tryRef));
      return keep(combines, key, combineOnce(input, main, context, membersHash,
        (charges) => callerOf(transport, ready.config, input, tryRef, undefined, undefined, charges), haikuOf(transport))
        .catch(() => noneOf("TRANSPORT")));
    },

    async fit(input, signal) {
      const transport = deps.transport;
      if (deps.route === "NONE" || transport === null) return noneOf("OFF");
      const lock = verifyStartCheck(deps.key, { ownerScope: input.ownerScope, questionLine: input.question_line, planKey: input.planKey,
        settingsVersion: null, ref: input.check_ref, originalQuestionLine: undefined });
      const ready = await readyFor(input);
      if (typeof ready === "string") return noneOf(ready);
      if (signal.aborted) return noneOf("NOT_ASKED");
      const seat = haikuOf(transport);
      if (seat === null) return noneOf("TRANSPORT");
      // Raced with fitDeadlineMs; a key it was not given is refused by the fit's own reader (no usable reply: none UNREADABLE).
      const fitted = await within(timing.fitDeadlineMs, mapFitOwnPath({ questionLine: input.question_line, languageName: lock.language.name,
        languageTag: lock.language.code, ownText: input.own_text, paths: input.paths, seat,
        caller: callerOf(transport, ready.config, input, startTryRefOfCheck(deps.key, input.ownerScope, input.check_ref)) }))
        .catch(() => "THREW" as const);
      if (fitted === "DEADLINE") return noneOf("DEADLINE");
      if (fitted === "THREW") return noneOf("TRANSPORT");
      return fitted === null ? noneOf("UNREADABLE") : Object.freeze({ source: "AI" as const, fits_key: fitted.fitsKey });
    }
  };
  return Object.freeze(port);
}
