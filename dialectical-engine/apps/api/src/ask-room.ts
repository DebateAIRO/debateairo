import { validatePreviewProviderTestConfig, previewPlanTierRosters, type PreviewProviderTestConfig } from "@debateai/providers";
import type { Pool, PoolClient } from "pg";
import { PLAN_TIER_ROSTERS, digSharePercent, type AskRequest, type DigLinkMode, type RunQuotaExpected } from "@debateai/contract";
import { exhaustive, TypedDomainError, type FundingBasis, type InternalGrant, type InternalRunFundingState } from "@debateai/kernel";
import {
  ownExamplesMicrosOf, BORROW_CARRIES_ACROSS_MONTH,
  borrowPercent,
  costEnvelopeDay,
  decideAdmission,
  decideRoom,
  deriveBorrows,
  startLimitMicros,
  tiledWindows,
  waitingUntil,
  withSpendDecisionLock,
  type Admission,
  type AdmissionHold,
  type CostEstimator,
  type ExpectedFigure,
  type ReadyMinutesFigure,
  type PersonAllowanceSource,
  type PersonWindow,
  type RunSettingsClass,
  type ScopeRoom,
  type SpendScope,
  type TypicalCostEstimator,
  type TypicalRunClass,
  type TypicalRunCost,
  type WaitsFor,
  waitingShapeClassOf
} from "@debateai/budget";
import { recordRunSupersession, settingsRefusalCode, type RunOwnershipAccess, type RunWaitRepository, type WaitReason, type WaitingRun,
  type WaitingRunCursor, type WaitingRunRef } from "@debateai/db";
import { debateShapePlanKeyOf, planById, type BillingPlans, type DebateShapePlanKey, type PlanId } from "@debateai/register";
import { journalSettingsCode } from "./admission-alarm.js";
import { carriedPicksOf, runShapeClassOf, startShapeOfCarried, type CarriedPaths } from "./debate-shape-ask.js";
import type { ReadmissionPlan } from "./readmission.js";
import type { WaitingHandoverPlan } from "./waiting-handover.js";

/** 0279's two answers, as the waiting line's own reads give them (the database package's index is pinned, so it names no new type). */
type WaitingDigPlace = NonNullable<Awaited<ReturnType<RunWaitRepository["readWaitingDig"]>>>;
type WaitingStartInRelease = Awaited<ReturnType<RunWaitRepository["startInRelease"]>>;
/** 0294's two reasons to wait for AIs: too few companies' could be reached, or the person chose to wait for the others. */
export type AisWait = NonNullable<WaitingRun["waitsForAis"]>;

/**
 * Budget spec 2026-09-28 §2.4–§2.7, amended by the paid-plans spec 2026-09-29
 * §2.4 and AMENDMENTS-R1 (A5, A16) — THE ROOM FOR A NEW QUESTION.
 *
 * One service decides, for the site's day and for each of the asker's own
 * windows, whether a question STARTs (with a hold of its estimate), WAITs in
 * line, or is refused because the person already has their waiting questions.
 * Hosted only, and only with the costEnvelopePolicy band published; without it
 * the API keeps today's 429 path and never builds this. Whether billing may be
 * on at all is B4a's `assertBillingReady`, asked at boot (main.ts), not here.
 *
 * `decide` runs the authoritative decision inside the site's day lock and the
 * person's lock (`withSpendDecisionLock`), at an instant read under those locks,
 * and hands the caller the SAME transaction, so the run's hold or its place in
 * line (with why it waits) is committed together with the decision that allowed
 * it. `precheck` asks the same question without the locks, first, so a question
 * that may not even wait is refused before any vendor is probed, and hands back
 * what it measured (`RoomPreview`) for the model picker to plan with. The line
 * is asked ONE question (`siteLineBlocking`), never walked: a run waiting only
 * for its own person holds nobody back (budget spec §2.3 rule 1). Figures never
 * reach a client: the answers on the wire are words.
 * Final review Part 1b, Important 1: a person window FULL only because of the
 * person's own running debates' counted holds is marked (`fullOnOwnHolds`), so
 * a question it alone makes wait is expected at the next tick and every answer
 * says why (`waitsFor: "OWN_DEBATES"`) instead of naming the window's reset.
 */
export class AskAlreadyWaitingError extends TypedDomainError {
  constructor(readonly runRef: string, readonly waitsUntil: Date, readonly waitsFor: WaitsFor | null = null) {
    super("ASK_ALREADY_WAITING", "One question can wait at a time; the waiting one starts first");
  }
}

/**
 * The most debates and digs one person can have waiting when the next one would wait for AIs. Waiting for AIs holds nobody back and uses
 * nothing, so it is not held to the one question that may wait for a full window (`waitingLinePerPerson`).
 */
const WAITING_FOR_AIS_PER_PERSON = 5;

/** A question that would wait for AIs while its person already has `WAITING_FOR_AIS_PER_PERSON` waiting: nothing is written. */
export class AskWaitingLimitError extends TypedDomainError {
  constructor() {
    super("ASK_WAITING_LIMIT", "As many of the person's debates and digs already wait as may; one more can wait when one of them starts");
  }
}

/**
 * How long a run that waits for AIs tells the line its own person's wait lasts (0083's PERSON reason with its next look). It is written
 * again long before it passes, and the line of this release never reads it. A release from before 0294 does, when an upload is undone: once
 * it has passed, that release holds everybody's new debates back until the run starts. So it is a whole day. (An hour after the reason was
 * last written that release also looks at the run each minute, whatever the time says, and asks the AIs to do it.)
 */
const AIS_WAIT_RECHECK_MS = 86_400_000;

/** Both, for whoever says or proves them. */
export const AIS_WAIT = Object.freeze({ perPerson: WAITING_FOR_AIS_PER_PERSON, recheckMs: AIS_WAIT_RECHECK_MS });

/**
 * Whether the AIs a waiting run needs can be reached now, as the waker found it (./waiting-for-ais.ts), asking no AI. READY: it may start.
 * TRY: it needs an AI that did not answer last time, so it may start only while no other run from the line is out that has not asked an AI yet.
 * BUSY: it waits for them. GONE: this release no longer has the AIs the run was admitted with. NOT_LOOKED: the waker looks only once
 * everything else would let the run start (LOOK_AT_AIS, nothing written), and asks again with what it found.
 */
export type AisStanding = "READY" | "TRY" | "BUSY" | "GONE" | "NOT_LOOKED";

/**
 * A question the room is asked. `registerVersion` (side-by-side spec §13, S10): the settings version the ask is admitted
 * on; the room estimates it with that version's estimator (`AskRoomOptions.estimatorFor`), and the locked decision asks
 * the gate whether this release has passed it (S11). Absent (a composition before S10): the room's own estimator, and
 * the release alone. `settingsUnavailable` (S11, ruling R47): this API could not load the active version, so the ask is
 * evaluated on the site version and the locked decision holds it (SWITCHING): it waits in line, nothing charged.
 */
export type RoomQuestion = Readonly<{
  access: RunOwnershipAccess; settingsClass: RunSettingsClass; fundingBasis?: FundingBasis; registerVersion?: number;
  settingsUnavailable?: true;
  /**
   * The AIs this question needs cannot be reached: the locked decision never starts it. It waits for them (0294), unless a window or the
   * site's day is full, when it waits for that as any question does.
   */
  waitsForAis?: AisWait;
  /**
   * Plan 2026-10-30 W3-2 (the money rule): a room read asked for a dig (its parent already checked as the person's and
   * below the deepest level, apps/api/src/dig-admission.ts). Its answer then carries the dig's share of today instead
   * of a new question's.
   * V4 start step, Task 79b (owner answer Q19 of 4 Nov; spec 2026-11-03 §4.4): `paths`, on a dig's read where the start step runs
   * (the dig is argued as paths): the most paths it may look into (How wide's widest, Free 3) and the web depth each would search
   * at (null: no web part, as on Free or with no search gate). The answer then also carries the dig's share for each path count.
   * `ownExamples` (true only; the end game, stage 2, Task 28b): the dig's paths will read their own examples, as its run will be marked.
   */
  dig?: Readonly<{ parentRunId: string; mode: DigLinkMode; picks: number | null; level?: number;
    paths?: Readonly<{ maxPaths: number; web: "QUICK" | "THOROUGH" | null; ownExamples?: true }>;
    /** The end game, stage 1: the first debate the dig may change has an end game (true only), so the dig may write its answer again. */
    rootResult?: true }>;
  /**
   * V4 start step, Task 38 (spec 2026-11-03 §2.6): a room read for a new question whose start step runs (GET /v1/asks/room,
   * `startStepWidthsFor`): How wide's widest choice, and the web depth each chosen path would search at (null: no web
   * part, as on Free or with no search gate). The answer then carries the share of today for each path count up to it.
   * `result` (true only; the end game, stage 1): the page says the person asked for a thing (`wants_thing=1`), on a version that writes
   * end games, so the figure plans the calls that give it, as the ask itself will. With a web depth, such a debate's paths also read their
   * own examples (Task 28b), so its web part counts them.
   */
  start?: Readonly<{ maxPaths: number; web: "QUICK" | "THOROUGH" | null; result?: true }>;
  /**
   * The ask's own choices for its expected figure (`expectedQuestionOf`), set by the ask, where the room read derives them from
   * `start` or `dig`: a debate's start or a dig, the web depth its receipt reads at (null: none), and where its paths come from.
   */
  expected?: Readonly<{ origin: "START" | "DIG"; web: "QUICK" | "THOROUGH" | null; pathsSource: ExpectedPathsSource; digLevel: number;
    /** The ask asked for a thing (its start shape's `result`), so its figure plans the end game's calls. */
    result?: true;
    /** Intent first, part 3a (Task 8 review, fix 1): a dig of a debate that has a result (true only), so its figure plans the rebuild. */
    rootResult?: true }>;
}>;

/** Where a path debate's paths come from: the person's menu, the run's own list, or a dig's picks. */
export type ExpectedPathsSource = "MENU" | "RUN_BUILT" | "DIG_PICKS";

/**
 * One question's expected figure as the room asks for it: the question's class at the width asked (its shape's `paths`), its web
 * depth, a debate's start or a dig, and where its paths come from. The version's estimator works out the kind and the planned calls.
 */
export type ExpectedQuestion = Readonly<{
  settingsClass: RunSettingsClass & Readonly<{ shape: NonNullable<RunSettingsClass["shape"]> }>;
  paths: number;
  web: "QUICK" | "THOROUGH" | null;
  origin: "START" | "DIG";
  pathsSource: ExpectedPathsSource;
  /** A dig's level (1 for a dig of the first debate; 1 for a start): the paths above it its climb rewrites. */
  digLevel: number;
  /**
   * A debate's start that asks for a thing (true only): from the ask's own `expected`, or from what the page said of it on a room read
   * (`RoomQuestion.start.result`), so the word before Start and the hold at Start plan the same end game.
   */
  result?: true;
  /**
   * A dig (never a start) of a debate whose answer is an end game (true only): after the dig the update writes the whole answer again
   * (`PlannedDebate.endGameUpdate`).
   */
  rootResult?: true;
}>;

/** A settings version's expected figure (apps/api/src/expected-room.ts); null when it cannot plan the question (no path debate). */
export interface ExpectedRoomEstimator {
  expected(question: ExpectedQuestion): Promise<ExpectedFigure | null>;
  /**
   * Finding 22 (design C): how long a debate of the question's kind usually takes until its answer is ready, measured from its kind's
   * finished runs (0270); null while too few finished. Absent: the version never says it.
   */
  ready?(question: ExpectedQuestion): Promise<ReadyMinutesFigure | null>;
}

/**
 * The expected question for `paths` paths: null for a class without a shape (no path debate to plan). The ask names its own choices
 * (`RoomQuestion.expected`, from the start shape it will run: debate-shape-ask.ts `askStartShapeOf`). A room read plans what the page
 * sends for the choice it shows through the same rule (`startShapeOfCarried`): a first debate of `paths` paths chosen from its menu; a
 * dig at its own width carries its picks (one path per pick, `carriedPicksOf`; none: it builds one path of its own), and at another
 * width that many combined picks. A dig's web depth is its paths', a start's its own, and a dig's level its own.
 */
export function expectedQuestionOf(question: RoomQuestion, paths: number): ExpectedQuestion | null {
  const shape = question.settingsClass.shape;
  if (shape === undefined || !Number.isSafeInteger(paths) || paths < 1) return null;
  const dig = question.dig;
  const asked = question.expected;
  const origin = asked?.origin ?? (dig === undefined ? "START" as const : "DIG" as const);
  const web = asked !== undefined ? asked.web : dig !== undefined ? dig.paths?.web ?? null : question.start?.web ?? null;
  const carried: CarriedPaths = origin === "START" ? Object.freeze({ source: "MENU" as const, count: paths })
    : paths === ownPathsOf(question) ? carriedPicksOf(Math.max(dig?.picks ?? 0, 0)) : Object.freeze({ source: "DIG_PICKS" as const, count: paths });
  const run = asked !== undefined ? { paths, pathsSource: asked.pathsSource } : startShapeOfCarried(carried, origin === "DIG", paths);
  const result = asked !== undefined ? asked.result : origin === "START" ? question.start?.result : undefined;
  // A level below a dig of the first debate (a public tree's first level reads as 0 there) climbs nothing either.
  const digLevel = Math.max(1, asked?.digLevel ?? dig?.level ?? 1);
  return Object.freeze({
    settingsClass: Object.freeze({ ...question.settingsClass, shape: Object.freeze({ ...shape, paths: run.paths }) }),
    paths: run.paths, web, origin, pathsSource: run.pathsSource, digLevel, ...(result === true ? { result: true as const } : {}),
    ...(origin === "DIG" && (asked?.rootResult ?? dig?.rootResult) === true ? { rootResult: true as const } : {})
  });
}

/** The width a question is asked for: its class's paths, else a dig's picks (one at least); null for a start without paths. */
export function ownPathsOf(question: RoomQuestion): number | null {
  const paths = question.settingsClass.shape?.paths;
  if (paths !== undefined) return paths;
  return question.dig === undefined ? null : Math.max(question.dig.picks ?? 1, 1);
}

/**
 * The expected figure the locked decision measured the question with, and its shares as the person is shown them (null for a
 * team-funded ask, which is shown none, or without a month to show them of). The ask stores both with its run.
 */
export type ExpectedAtDecision = Readonly<{ figure: ExpectedFigure; share: TypicalShare | null }>;

export type RoomDecision = Extract<Admission, { kind: "START" | "WAIT" }>;
export type RoomDecisionContext = Readonly<{
  admission: RoomDecision;
  estimateMicros: number;
  /** The question's expected figure, when the room measured it with one (its high figure is then `estimateMicros`). */
  expected?: ExpectedAtDecision;
  /** The instant the decision was measured at, read under its locks. */
  now: Date;
  /** The decision's own transaction: write the hold or the wait row on it. */
  tx: PoolClient;
  /** The question waits for AIs (0294), and for nothing else. */
  waitsForAis?: AisWait;
}>;

/** One of the person's windows as the room measured it: used = spent in the window + the person's counted holds. */
export type RoomWindowUse = Readonly<{
  scope: PersonWindow["scope"];
  limitMicros: number;
  usedMicros: number;
  resetsAt: Date;
  closeBasisPoints: number;
}>;

/**
 * What the unlocked first look found (never sent to a client): the admission it
 * would make, the estimate it was made with, the instant, the person's windows
 * as measured — empty for a legacy asker, billing off or local mode — and why a
 * question so measured would wait: the same classification `enterWait` records
 * (SITE, or PERSON with the instant the person's own block can first lift: the
 * latest reset among the windows full on spend alone, or the next whole minute
 * when only the person's own live holds fill them). S2's picker plans a waiting
 * question for that instant; it is computed for every answer, START included.
 */
export type RoomPreview = Readonly<{
  admission: RoomDecision;
  estimateMicros: number;
  now: Date;
  personUses: ReadonlyArray<RoomWindowUse>;
  waitReason: WaitReason;
}>;

export interface AskRoomSpend {
  readDaySpentMicros(day: string): Promise<number>;
  readSiteCountedHoldsMicros(day: string): Promise<number>;
  readOwnerSpentMicros(ownerRef: string, from: Date, to: Date, funding?: FundingBasis, scope?: SpendScope): Promise<number>;
  readOwnerCountedHoldsMicros(ownerRef: string, funding?: FundingBasis): Promise<number>;
  /** NV-43: one owner's RUN+STORY spend charged on `day` and their live runs' unspent holds, billing on or off. */
  readOwnerDaySpentMicros?(ownerRef: string, day: string): Promise<number>;
  readOwnerLiveHoldsMicros?(ownerRef: string): Promise<number>;
  openHold(client: PoolClient, input: Readonly<{ runId: string; heldMicros: number }>): Promise<void>;
  /** The money rule's borrow chain, in one query (`PostgresModelSpendStore`); absent: one `readOwnerSpentMicros` per window. */
  readOwnerSpentInRangesMicros?(ownerRef: string, ranges: ReadonlyArray<Readonly<{ from: Date; to: Date }>>,
    funding?: FundingBasis): Promise<readonly number[]>;
  /** The money rule's borrow notice: the window's charges, oldest first, with their runs; absent: no notice is named. */
  readOwnerChargesMicros?(ownerRef: string, from: Date, to: Date): Promise<ReadonlyArray<Readonly<{ runId: string; chargeMicros: number }>>>;
  /** 0243: the expected figure a run was asked with, written once on the decision's transaction; absent: nothing is stored. */
  recordExpectedFigure?(client: PoolClient, input: Readonly<{ runId: string; figure: ExpectedFigure; share: StoredExpectedShare | null }>): Promise<void>;
  /** 0243: a waiting run's stored high member, read on its start's transaction or the room's pool; absent, or null: the run has none. */
  readExpectedHighMicros?(client: Pick<PoolClient, "query">, runId: string): Promise<number | null>;
}

/** The shares an expected figure was shown as, as 0243 stores them: the month's three, and the day's where the plan has one. */
export type StoredExpectedShare = Readonly<{ monthPermille: number; monthLowPermille: number; monthHighPermille: number;
  day: Readonly<{ permille: number; lowPermille: number; highPermille: number }> | null }>;

/** A share as shown, as 0243 stores it (a share without a low member stores its typical one as its low). */
export function storedExpectedShareOf(share: TypicalShare): StoredExpectedShare {
  const day = share.dayPermille === undefined || share.dayHighPermille === undefined ? null
    : Object.freeze({ permille: share.dayPermille, lowPermille: share.dayLowPermille ?? share.dayPermille, highPermille: share.dayHighPermille });
  return Object.freeze({ monthPermille: share.monthPermille, monthLowPermille: share.monthLowPermille ?? share.monthPermille,
    monthHighPermille: share.monthHighPermille, day });
}

/** B3's `RunWaitRepository`, as the room reads and writes the line. */
export interface AskRoomLine {
  /** Budget spec §2.3 rule 1: does any waiting run hold a new question back? One statement. */
  siteLineBlocking(now: Date): Promise<boolean>;
  /** B7b: one page of the runs worth trying this tick, oldest first, after the cursor. */
  wakeCandidates(input: Readonly<{
    now: Date;
    after: WaitingRunCursor | null;
    limit: number;
    everyPerson: boolean;
    waitsForAis?: boolean;
  }>): Promise<ReadonlyArray<WaitingRun>>;
  waitingForOwner(ownerRef: string): Promise<ReadonlyArray<WaitingRunRef>>;
  waitingForLegacyAsker(legacyAskerId: string): Promise<ReadonlyArray<WaitingRunRef>>;
  readWaiting(runId: string): Promise<WaitingRun | null>;
  isWaiting(executor: Pick<PoolClient, "query">, runId: string): Promise<boolean>;
  enterWait(client: PoolClient, runId: string, at: Date): Promise<void>;
  recordReason(client: PoolClient, runId: string, reason: WaitReason & Readonly<{ at: Date }>): Promise<void>;
  markStarted(client: PoolClient, runId: string, at: Date): Promise<void>;
  /** 0279: a waiting run started in another release than its own, on the same run. Asked only with a HAND_OVER plan. */
  startInRelease?(client: PoolClient, input: Readonly<{
    runId: string; at: Date; toReleaseKey: string; toRegisterVersion: number;
  }>): Promise<WaitingStartInRelease>;
  /** 0294: a run that is back in line starts again, where it stands or moved to a release first. Absent: no run of this line goes back in it. */
  startReturned?(client: PoolClient, input: Readonly<{
    runId: string; at: Date; to: Readonly<{ releaseKey: string; registerVersion: number }> | null;
  }>): Promise<WaitingStartInRelease>;
  /** 0279: what became of a waiting dig's place, null for a run that is no dig. Absent: no run is known to be a dig. */
  readWaitingDig?(client: PoolClient, runId: string): Promise<WaitingDigPlace | null>;
  /** 0294: the run waits for AIs, or no more. Absent: no run of this line ever waits for AIs. */
  recordAisWait?(client: PoolClient, runId: string, waitsFor: AisWait | "REACHED", at: Date): Promise<boolean>;
  /** 0294: how many runs started from the line have asked no AI yet. Absent: none is known. */
  startsOut?(client: PoolClient, now: Date): Promise<number>;
  /** 0294: one page of the runs that wait for AIs, oldest first, after the cursor. */
  aisCandidates?(input: Readonly<{ after: WaitingRunCursor | null; limit: number }>): Promise<ReadonlyArray<WaitingRun>>;
}

/** B5's `EntitlementRepository`, the two methods the room needs. Null while billing is off. */
export interface AskRoomEntitlements {
  current(ownerRef: string, now: Date): Promise<Readonly<{ planId: PlanId; eventId: string }>>;
  readRunFundingBasis?(runId: string): Promise<FundingBasis | null>;
  recordRunChargeScope(client: PoolClient, input: Readonly<{runId: string; ownerRef: string; admittedAt: Date}> &
    (Readonly<{planId: PlanId; entitlementEventId: string}> | Readonly<{basis: FundingBasis}>)): Promise<void>;
}

/**
 * Side-by-side C8 review — the one lock that serializes the site's debate count, in every decision and every waker's
 * start, across days. A leaf: always taken after the day and person locks (`#locked`), and nothing taken after it is
 * taken before it by any other path (the decision's reads and writes on its own transaction, the first job's sequence
 * row last). The single-key `bigint` form over `hashtextextended(<text>, 0)`, as tests/architecture/v28-advisory-lock-shape.test.ts explains.
 */
const SITE_CONCURRENT_DEBATES_LOCK = "SELECT pg_advisory_xact_lock(hashtextextended('debateai.site_concurrent_debates', 0))";

/**
 * Side-by-side uploads spec 2026-10-21 §9, §13 (plan C task C8) — WHAT HOLDS EVERY NEW DEBATE BACK, read inside the
 * spend-decision lock on the decision's own transaction (`PostgresAskAdmissionGate`, ./release-state.ts):
 *
 * - `ownReleaseIsCurrent` — the release watcher's rule, read now and not from the watcher's last poll: this release is
 *   the one `core.read_current_release()` names, or none is named and the deployment is not hosted. An ask the API
 *   admits while a switch moves the traffic away waits in line (SWITCHING) instead of starting on the old release.
 *   Side-by-side spec §13 (Task S11): given the version the decision would start on, this release must also have
 *   passed it (0124's `register.settings_version_passed`), else SWITCHING too.
 * - `activeDebates` — the runs with a READY or CLAIMED job, across every release; at `siteConcurrentDebates` (the
 *   runners' own capacity) the question waits in line (SITE_BUSY). The day lock does NOT serialize it: two decisions on
 *   either side of midnight UTC hold different day keys. So the room counts under one constant site-wide transaction
 *   lock (`SITE_CONCURRENT_DEBATES_LOCK`) on the same transaction, taken after the day and person locks, held to the
 *   COMMIT: the count and the start are one step, and two asks never both take the eighth place.
 *
 * A room without a gate (every room before C8, and every test that builds none) decides exactly as before.
 */
export interface AskAdmissionGate {
  readonly releaseKey: string;
  readonly siteConcurrentDebates: number;
  /**
   * Side-by-side spec §13 "The API re-checks at admission" (Task S11): with `registerVersion`, the version the decision
   * would start on, current also needs (this release, that version) passed — one query more, after the release read,
   * on the same transaction; false either way is SWITCHING.
   */
  ownReleaseIsCurrent(tx: Pick<PoolClient, "query">, registerVersion?: number): Promise<boolean>;
  activeDebates(tx: Pick<PoolClient, "query">): Promise<number>;
  /**
   * Side-by-side spec §13 (C14, Task S13): the active settings version (the activation pointer, or the site version
   * while it is empty), read on the decision's own transaction. Asked by `startWaiting` only, first: a waiting run whose
   * version is not this one is re-admitted onto it (the two-phase rule), and the re-check above asks about the version
   * the start will actually run on. Absent (a gate built without the site version, every test that builds none): no
   * version is compared, Phase 1's start.
   */
  readonly activeSettingsVersion?: (tx: Pick<PoolClient, "query">) => Promise<number>;
  /**
   * NV-48 (security audit run 3): the person's share of the site's places (`OWNER_CONCURRENT_DEBATES`), and their own
   * runs with a READY or CLAIMED job across every release, read on the decision's own transaction. At the share the
   * question waits as the person's own wait (PERSON_BUSY). Both or neither; absent (a gate a test builds without them):
   * no person's share, as before.
   */
  readonly ownerConcurrentDebates?: number;
  readonly ownerActiveDebates?: (tx: Pick<PoolClient, "query">, ownerRef: string) => Promise<number>;
}

export type AskRoomOptions = Readonly<{
  /** A pool of its own: see `withSpendDecisionLock`. */
  lockPool: Pool;
  spend: AskRoomSpend;
  line: AskRoomLine;
  estimator: CostEstimator;
  /**
   * Side-by-side spec §13 (S9 composes it; S10 reads it): the estimator of a settings version (its own per-run cap). A
   * question that names its version (`RoomQuestion.registerVersion`) and a waiting run stamped with one
   * (`WaitingRun.registerVersion`) are estimated with it; absent, or for a question or run without a version, the
   * estimate is `estimator`'s. A version whose estimator cannot be had is estimated with `estimator` (one
   * ADMISSION_ESTIMATOR_FALLBACK line per version): an estimate never refuses an ask or strands a waiting run.
   */
  estimatorFor?: (registerVersion: number) => Promise<CostEstimator>;
  /**
   * The typical figure's estimator for a settings version (undefined: the site version's), what similar finished runs were
   * really charged, for the typical shares a room read shows. It decides nothing. Absent, null, or one that cannot be had: the
   * read carries no typical share, and the page shows today's line.
   */
  typicalEstimatorFor?: (registerVersion: number | undefined) => Promise<TypicalCostEstimator | null>;
  /**
   * The expected figure's estimator for a settings version (undefined: the site version's). Where it answers for a question, the
   * room measures the question with the figure's HIGH member instead of `estimator`'s (CLOSE, "should fit / may pause", the shares
   * and the hold), and shows its typical, low and high members as the typical shares. Absent, null, one that cannot be had, or
   * a question it cannot plan: today's figures.
   */
  expectedEstimatorFor?: (registerVersion: number | undefined) => Promise<ExpectedRoomEstimator | null>;
  personAllowance: PersonAllowanceSource;
  entitlements: AskRoomEntitlements | null;
  /**
   * B4a's plans while billing is on (absent or null while it is off). The waker
   * checks a waking run's tier against its owner's plan NOW (B7b): a premium run
   * is never started for a person whose plan has dropped to Free.
   */
  billingPlans?: BillingPlans | null;
  funding?: Readonly<{
    resolveAskFunding(ownerRef: string, now: Date): Promise<FundingBasis>;
    readGrant(ownerRef: string, now: Date, context?: Readonly<{runId: string}>): Promise<InternalGrant | null>;
    assertProviderFundingAdmission(runId: string, now: Date): Promise<void>;
    readRunFundingState(runId:string):Promise<InternalRunFundingState>;
    readSubscriptionWindows(ownerRef: string, now: Date): Promise<readonly PersonWindow[]>;
    /** Decision 24: the team's one month, over every grant. Only a new question or dig asks; a running debate never does. */
    readTeamRoom?(estimateMicros: number): Promise<"NOT_SET" | "FITS" | "FULL">;
  }>;
  dailyCeilingMicros: number;
  closeBasisPoints: number;
  waitingLinePerPerson: number;
  /**
   * NV-43 (security audit run 3): one owner's share of the site's day, in micros (`ownerDayShareMicrosOf`), measured
   * only for an owner with no window of their own (billing off) as one more room, PERSON_DAY. Needs both of the
   * spend's NV-43 readers. Absent: no share (the room of every test that builds none); main.ts and the practice always
   * pass it.
   */
  ownerDayShareMicros?: number;
  clock?: () => Date;
  /** Side-by-side C8: the site's cap and the release re-check, asked by `decide` and `startWaiting` only. */
  gate?: AskAdmissionGate;
}>;

/** What `PostgresAskApplication` asks of the room (B6a/B6b). */
export interface AskRoomPort {
  precheck(question: RoomQuestion): Promise<RoomPreview>;
  decide<T>(question: RoomQuestion, apply: (context: RoomDecisionContext) => Promise<T>): Promise<T>;
  /** The place in line and why it waits, on the transaction `decide` handed over (only there). */
  enterWait(tx: PoolClient, runId: string, at: Date): Promise<void>;
  openStart(tx: PoolClient, input: Readonly<{
    runId: string;
    access: RunOwnershipAccess;
    heldMicros: number;
    now: Date;
  }>): Promise<void>;
  expectedStart(runId: string): Promise<ExpectedStart | null>;
  /**
   * 0243: the decision's expected figure stored for the run, on the decision's transaction (only there), after its hold or wait; it
   * answers the figure as stored, as the person reads it back (`ledger.read_own_run_expected`: the basis and the month's shares), or
   * null when nothing was stored or none is shown (a team-funded person).
   */
  recordExpected?(tx: PoolClient, runId: string, expected: ExpectedAtDecision): Promise<RunQuotaExpected | null>;
}

/** A waiting run's expected start and the limit it waits for; `waitsFor` only when no reset is what it waits for. */
export type ExpectedStart = Readonly<{ waitsUntil: Date; scope: SpendScope; waitsFor?: WaitsFor;
  /** It waits for AIs (0294), so no start can be told: `waitsUntil` is only the waker's next look. */
  waitsForAis?: AisWait }>;

/**
 * Budget spec §2.7 (B7a): what GET /v1/asks/room answers, before the wire's snake
 * case. `waitsFor` (Important 1) only on FULL or ALREADY_WAITING, and only when
 * the person's own running debates are all that fill their windows.
 */
export type AskRoomAnswer = Readonly<{
  room: "FITS" | "CLOSE" | "FULL" | "ALREADY_WAITING";
  scope: SpendScope | null;
  resetsAt: Date | null;
  waitingRunRef: string | null;
  planId: PlanId | null;
  funding?: Readonly<{kind:"INTERNAL"; expiresAt:Date}>;
  waitsFor?: WaitsFor;
  /**
   * The money rule (owner, 31 Oct; W3-2), on a billingPlans v4 person only. `newStarts`: a person window is full, so new
   * questions and digs wait for its reset (running work goes on). `startSharePercent` / `digSharePercent`: the
   * estimate of what is being read for (a new question, or a dig) as a share of today, in steps of 5 (Free: of its
   * month, its only window). `reserve`: the final-answer reserve is kept (always, under the money rule).
   */
  newStarts?: "BLOCKED_UNTIL_RESET";
  startSharePercent?: number;
  digSharePercent?: number;
  reserve?: "KEPT";
  /**
   * The money rule, on a CLOSE room named by the person's month: FITS when what the month has used plus the estimate of
   * what is read for (a dig's with its web part and what follows it) stays within the month, MAY_PAUSE when it does not.
   * The month is the wall for running work, so the page promises a full run to neither.
   */
  monthFit?: "FITS" | "MAY_PAUSE";
  /**
   * V4 start step, Task 38: on a new question's read with a start (`RoomQuestion.start`), under the money rule and on
   * neither a dig nor an internal grant: entry i - 1 is a debate of i paths' estimate (its arguing and, with a web depth,
   * its web part) as a whole share of today (`wholeSharePercent`), for i from 1 to the widest choice.
   */
  startShareByPaths?: readonly number[];
  /**
   * V4 start step, Task 79b (owner answer Q19: "a dig's share follows a combine"): on a dig's read with `dig.paths`, under the money
   * rule and not on an internal grant: entry i - 1 is the dig of i paths (its arguing, its web part from a dig, and what follows a
   * dig) as a whole share of today (`wholeSharePercent`), for i from 1 to `dig.paths.maxPaths`. Beside `digSharePercent`, which stays.
   */
  digShareByPaths?: readonly number[];
  /**
   * The typical shares, beside the members above and under the same conditions (the money rule, a window to show them of, no
   * internal grant), when the typical estimator can be had: what similar finished runs usually take and rarely go past
   * (`TypicalShare`). `startTypicalShare` / `digTypicalShare`: the question's own class, beside `startSharePercent` /
   * `digSharePercent`; `startTypicalShareByPaths` / `digTypicalShareByPaths`: entry i - 1 for i paths, beside
   * `startShareByPaths` / `digShareByPaths`.
   */
  startTypicalShare?: TypicalShare;
  digTypicalShare?: TypicalShare;
  startTypicalShareByPaths?: readonly TypicalShare[];
  digTypicalShareByPaths?: readonly TypicalShare[];
  /**
   * Finding 22 (design C, 14 Dec 2026): on a new question's read with a start, entry i - 1 is how long a debate of i paths usually
   * takes until its answer is ready (null: too few of its kind finished yet), for i from 1 to the widest choice. Not money: also on
   * an internal grant. Absent when no width is measured, or the version has no expected figure.
   */
  startReadyByPaths?: readonly (ReadyMinutesFigure | null)[];
}>;

/**
 * A typical figure and its high one as shares, in tenths of a percent (`sharePermille`), of the person's month and, on a plan
 * with a day, of today. Each is of the window's whole limit, as the usage bars and a finished run's share are.
 */
export type TypicalShare = Readonly<{ monthPermille: number; monthHighPermille: number; dayPermille?: number; dayHighPermille?: number;
  /** From the expected figure only: its low member's shares and its basis (MEASURED, or FIRST: the page then shows a range). */
  monthLowPermille?: number; dayLowPermille?: number; basis?: "MEASURED" | "FIRST" }>;

export interface AskRoomReader {
  readRoom(question: RoomQuestion): Promise<AskRoomAnswer>;
  /**
   * Decisions 29 and 31: whether the person's pool has anything left for step 2's small AI, and what funds them. Empty: a window spent to its
   * limit (holds aside: a running debate does not empty it), measured as the room measures a start. Optional for a room that cannot say.
   */
  readPersonPool?(ownerRef: string, now: Date): Promise<Readonly<{ empty: boolean; funding: FundingBasis | null }>>;
}

/**
 * B7b: what trying to start one waiting run came to. Side-by-side C8: SITE_BUSY, the site runs its cap of debates;
 * SWITCHING, this release is not the current one. Either ends the waker's pass, as SITE_FULL does.
 * Side-by-side C11 (spec §4, O3): STARTED names the run that started — the waiting run itself, or the NEW run that
 * re-admits it. NEEDS_READMISSION: another release admitted the run (or the plan was made for another billing plan),
 * nothing was written, and the waker plans its re-admission for `planId`, the billing plan read under the lock (null
 * without billing, for a legacy asker or for internal funding). C11 review: phase one's answer also carries `preview`,
 * the room as it measured this run under the lock (its START, the instant, and the owner's windows), so the waker plans
 * the new run inside the person's room exactly as `#submitWithRoom` does (`personRoomOf(preview)`); a second
 * NEEDS_READMISSION (the plan moved) carries none. ASK_AGAIN: the room would start it, but the new version no longer
 * offers one of its choices; nothing was written, and the waker closes it ("please ask again"). NEEDS_READMISSION's `sameRun`
 * says the run is never re-admitted: a dig, whose new run would carry none of its records, or one that started once and is back in line (0294). DIG_PLACE_GONE: the public
 * debate (or the private copy) a waiting dig was pressed on is not there for it any more; nothing was written, and the
 * waker closes it. ASK_AGAIN too: such a run, admitted by this release on a version it no longer passes.
 */
export type WaitingStart<T> =
  | Readonly<{ kind: "STARTED"; runId: string; value: T }>
  | Readonly<{ kind: "SITE_FULL" | "PERSON_FULL" | "GONE" | "PLAN_CHANGED" | "FUNDING_FAILED" | "ACCOUNT_HELD" }>
  | Readonly<{ kind: "SITE_BUSY" | "SWITCHING" | "ASK_AGAIN" | "WAITS_FOR_AIS" | "LOOK_AT_AIS" }>
  | Readonly<{ kind: "DIG_PLACE_GONE"; place: Exclude<WaitingDigPlace, "OPEN"> }>
  | Readonly<{ kind: "NEEDS_READMISSION"; planId: PlanId | null; preview?: RoomPreview; sameRun?: true }>;

/**
 * Side-by-side C11: what the waker hands `startWaiting` the second time, once it has planned a re-admission outside
 * every lock (apps/api/src/readmission.ts). `createRun` writes the NEW run (its row, pins and memory question, the way
 * `#submitWithRoom` writes a new run) and returns its id, committed; the room calls it only after START is decided,
 * under the spend lock, and at most once. A HAND_OVER plan (apps/api/src/waiting-handover.ts) writes no new run: the
 * room starts the waiting run itself in this release, on `registerVersion`, which that plan always names.
 */
export type Readmission = Readonly<{
  plan: Extract<ReadmissionPlan, { kind: "READMIT" | "ASK_AGAIN" }> | Extract<WaitingHandoverPlan, { kind: "HAND_OVER" }>;
  createRun(): Promise<string>;
  /**
   * Side-by-side spec §13 (Task S11): the settings version the new run is admitted on (the one `createRun` stamps); the
   * START re-checks that this release has passed it. Absent: the release alone.
   */
  registerVersion?: number;
}>;

/** What the waker asks of the room (B7b). */
export interface AskWaitingLinePort {
  /** `waitsForAis` (0294): the runs marked as waiting for AIs too, for a tick that does not look at the AIs. */
  wakeCandidates(input: Readonly<{ after: WaitingRunCursor | null; everyPerson: boolean; waitsForAis?: boolean }>): Promise<ReadonlyArray<WaitingRun>>;
  /**
   * `enqueue` queues the started run's first job on the transaction it is given (the start's own, as its last
   * statement); side-by-side C11: `runId` is the run that starts, the new run of a re-admission included.
   */
  startWaiting<T>(
    run: WaitingRun, enqueue: (tx: PoolClient, runId: string) => Promise<T>, readmission?: Readmission, ais?: AisStanding
  ): Promise<WaitingStart<T>>;
  /** 0294: one page (a hundred at most) of the runs that wait for AIs, oldest first, after the cursor. */
  aisCandidates?(input: Readonly<{ after: WaitingRunCursor | null }>): Promise<ReadonlyArray<WaitingRun>>;
}

/**
 * B7b — THE WAKER'S CLOCK: `tick` on every whole minute, the very instants
 * `nextWholeMinute` announces to a question that waits for the waker (budget
 * spec §2.7: "the next tick, the next whole minute"). Each tick schedules the
 * next from the clock, so the ticks never drift off the minute. Unref'd: it never
 * keeps a process alive; `stop` clears the pending tick.
 */
export function everyWholeMinute(tick: () => unknown, clock: () => Date = () => new Date()): Readonly<{ stop(): void }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const schedule = (): void => {
    if (stopped) return;
    const now = clock();
    timer = setTimeout(() => {
      schedule();
      tick();
    }, nextWholeMinute(now).getTime() - now.getTime());
    timer.unref();
  };
  schedule();
  return Object.freeze({
    stop: () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
    }
  });
}

/**
 * Every scope's room, the person's windows as measured for them, and why a question so measured would wait. `moneyRule`:
 * the person's windows are billingPlans v4's (the owner's money rule of 31 Oct applies to them).
 */
type RoomMeasure = Readonly<{
  rooms: ReadonlyArray<ScopeRoom>;
  personUses: ReadonlyArray<RoomWindowUse>;
  waitReason: WaitReason;
  moneyRule: boolean;
  /** NV-43: the owner's day share is FULL; only ever true for an owner with no window (billing off). */
  ownerShareFull: boolean;
  /** The whole limits of the person's month and day windows (null: no such window), for the typical shares. */
  quotaLimits: QuotaLimits;
}>;

export type QuotaLimits = Readonly<{ monthMicros: number | null; dayMicros: number | null }>;

type RoomEvaluation = Readonly<{
  admission: Admission;
  /** The question's expected figure at its own width; null: measured with `estimator`'s figure, as before. */
  expected: ExpectedFigure | null;
  rooms: ReadonlyArray<ScopeRoom>;
  personUses: ReadonlyArray<RoomWindowUse>;
  waitReason: WaitReason;
  moneyRule: boolean;
  quotaLimits: QuotaLimits;
  estimateMicros: number;
  waiting: ReadonlyArray<WaitingRunRef>;
  waits: Readonly<{ waitsUntil: Date; worstScope: SpendScope; waitsFor?: WaitsFor }>;
  /** The question waits for AIs, and for nothing else. */
  waitsForAis?: AisWait;
}>;

/** A billingPlans v4 window, under the owner's money rule (31 Oct): a borrowing day or week, or a month with its reserve. */
export function isMoneyRuleWindow(window: PersonWindow): boolean {
  return window.borrows === true || window.keepsReserveMicros !== undefined;
}

/** The money rule's "today" (W3-2): the person's day, or Free's month (its only window); undefined with neither. */
function todayOf(evaluation: Pick<RoomEvaluation, "personUses">): RoomWindowUse | undefined {
  return evaluation.personUses.find((use) => use.scope === "PERSON_DAY")
    ?? evaluation.personUses.find((use) => use.scope === "PERSON_MONTH");
}

/**
 * V4 start step, Task 38 (spec 2026-11-03 §2.6, "+4% for 7 paths"): an estimate as a WHOLE share of today, so one path
 * more or less always shows (the share of today in steps of 5, `digSharePercent`, would hide it). 0 for nothing; else
 * rounded half up, at least 1 and at most 100, in integers.
 */
export function wholeSharePercent(estimateMicros: number, limitMicros: number): number {
  if (!Number.isSafeInteger(estimateMicros) || estimateMicros < 0 || !Number.isSafeInteger(limitMicros) || limitMicros <= 0) {
    throw new RangeError("WHOLE_SHARE_INPUT_INVALID");
  }
  if (estimateMicros === 0) return 0;
  if (estimateMicros >= limitMicros) return 100;
  // round(estimate * 100 / limit), half up: floor((estimate * 200 + limit) / (limit * 2)).
  const percent = Math.floor((estimateMicros * 200 + limitMicros) / (limitMicros * 2));
  return Math.min(100, Math.max(1, percent));
}

/**
 * A figure as a share of a limit in tenths of a percent (12 is 1.2%), so a small share of a month never reads as 0 or 1%. 0 for
 * nothing; else rounded half up, at least 1 and at most 1000, in integers.
 */
export function sharePermille(micros: number, limitMicros: number): number {
  if (!Number.isSafeInteger(micros) || micros < 0 || !Number.isSafeInteger(limitMicros) || limitMicros <= 0) {
    throw new RangeError("SHARE_PERMILLE_INPUT_INVALID");
  }
  if (micros === 0) return 0;
  if (micros >= limitMicros) return 1000;
  const limit = BigInt(limitMicros);
  const permille = Number((BigInt(micros) * 2000n + limit) / (limit * 2n));
  return Math.min(1000, Math.max(1, permille));
}

/** A typical figure and its high one as shares of the month and, when there is one, of the day (`TypicalShare`). */
export function typicalShareOf(cost: TypicalRunCost, limits: QuotaLimits & Readonly<{ monthMicros: number }>): TypicalShare {
  const day = limits.dayMicros;
  return Object.freeze({
    monthPermille: sharePermille(cost.typicalMicros, limits.monthMicros),
    monthHighPermille: sharePermille(cost.highMicros, limits.monthMicros),
    ...(day === null ? {} : { dayPermille: sharePermille(cost.typicalMicros, day), dayHighPermille: sharePermille(cost.highMicros, day) })
  });
}

/** An expected figure's typical, low and high members as shares of the month and, when there is one, of the day, with its basis. */
export function expectedShareOf(figure: ExpectedFigure, limits: QuotaLimits & Readonly<{ monthMicros: number }>): TypicalShare {
  const day = limits.dayMicros;
  return Object.freeze({
    monthPermille: sharePermille(figure.typicalMicros, limits.monthMicros),
    monthHighPermille: sharePermille(figure.highMicros, limits.monthMicros),
    monthLowPermille: sharePermille(figure.lowMicros, limits.monthMicros),
    ...(day === null ? {} : { dayPermille: sharePermille(figure.typicalMicros, day), dayHighPermille: sharePermille(figure.highMicros, day),
      dayLowPermille: sharePermille(figure.lowMicros, day) }),
    basis: figure.basis
  });
}

/**
 * A typical share as the room read's body carries it (the contract's TypicalShareSchema): with an expected figure's, also its low
 * members and its basis.
 */
export function typicalShareBody(share: TypicalShare): Readonly<{
  month_permille: number; month_high_permille: number; day_permille?: number; day_high_permille?: number;
  month_low_permille?: number; day_low_permille?: number; basis?: "MEASURED" | "FIRST";
}> {
  const withDay = share.dayPermille !== undefined && share.dayHighPermille !== undefined;
  return Object.freeze({
    month_permille: share.monthPermille,
    month_high_permille: share.monthHighPermille,
    ...(!withDay ? {} : { day_permille: share.dayPermille, day_high_permille: share.dayHighPermille }),
    ...(share.monthLowPermille === undefined ? {} : { month_low_permille: share.monthLowPermille }),
    ...(!withDay || share.dayLowPermille === undefined ? {} : { day_low_permille: share.dayLowPermille }),
    ...(share.basis === undefined ? {} : { basis: share.basis })
  });
}

/**
 * The money rule's members of a room read (W3-2): the estimate as a share of today — the person's day, or Free's month
 * (its only window) — on a dig's read as `digSharePercent`, else as `startSharePercent`; and the reserve, always kept.
 * Nothing on a read whose windows are not billingPlans v4's.
 */
function moneyRuleMembers(question: RoomQuestion, evaluation: RoomEvaluation, digWebPartMicros: number = 0): Pick<AskRoomAnswer,
  "startSharePercent" | "digSharePercent" | "reserve"> {
  if (!evaluation.moneyRule) return {};
  const today = todayOf(evaluation);
  if (today === undefined) return { reserve: "KEPT" };
  // A dig's share counts its web part (R22 decision 9: up to 4 searches per chosen path, so more picks read as more of today) and the
  // automatic updates that follow it (the owner's ruling, 31 Oct), passed in together by the caller.
  const share = digSharePercent(evaluation.estimateMicros + digWebPartMicros, today.limitMicros);
  return question.dig === undefined
    ? { startSharePercent: share, reserve: "KEPT" }
    : { digSharePercent: share, reserve: "KEPT" };
}

/**
 * Whether the estimate of what a room read is for fits in what is left of the person's month, for a CLOSE room that
 * month names. Under the money rule only: there the month is the wall, and a running debate pauses at it. Measured as
 * the room is (used against the month's limit less the reserve kept inside it), with a dig's web part and what follows it.
 */
function monthFitOf(evaluation: RoomEvaluation, digPartsMicros: number): Pick<AskRoomAnswer, "monthFit"> {
  if (!evaluation.moneyRule) return {};
  const month = evaluation.personUses.find((use) => use.scope === "PERSON_MONTH");
  if (month === undefined) return {};
  return { monthFit: month.usedMicros + evaluation.estimateMicros + digPartsMicros <= month.limitMicros ? "FITS" : "MAY_PAUSE" };
}

/** The month and day limits an expected figure is shown as shares of: none without a month (as the typical shares). */
function expectedLimitsOf(evaluation: Pick<RoomEvaluation, "quotaLimits">): (QuotaLimits & Readonly<{ monthMicros: number }>) | null {
  const monthMicros = evaluation.quotaLimits.monthMicros;
  if (monthMicros === null || monthMicros < 1) return null;
  const dayMicros = evaluation.quotaLimits.dayMicros;
  return Object.freeze({ monthMicros, dayMicros: dayMicros !== null && dayMicros >= 1 ? dayMicros : null });
}

/**
 * The expected figure's shares as a room read shows them to the person, under the typical shares' conditions (the money rule, a
 * window to show them of, a month); null where it shows none.
 */
function expectedShareShown(evaluation: RoomEvaluation, figure: ExpectedFigure): TypicalShare | null {
  if (!evaluation.moneyRule || todayOf(evaluation) === undefined) return null;
  const limits = expectedLimitsOf(evaluation);
  return limits === null ? null : expectedShareOf(figure, limits);
}

/** What running work borrowed into one day or week window, and what that window is borrowing from the next. */
export type WindowBorrow = Readonly<{
  scope: "PERSON_DAY" | "PERSON_WEEK";
  /** How much lower this window started: what the windows before it used past their limits. */
  borrowedMicros: number;
  /** What this window is using of the NEXT one (its used plus borrowed past its limit). */
  overMicros: number;
  /** The next window's limit and start (the plan in force now). */
  nextLimitMicros: number;
  nextStartsAt: Date;
  /** Whether the page says so: the next window is this month's, or the cross-month switch carries the borrow on. */
  notice: boolean;
}>;

/**
 * THE MONEY RULE'S BORROW, DERIVED (owner, 31 Oct, point 3; W2-8's decision: no stored record). The day or week blocks
 * tile the month from its anchor (`tiledWindows`); each block's limit is the plan's in force at its start, read through
 * the person's allowance (one read at the month's start; only when that differs from now, one per block); each block's
 * use is the ledger's spend in it; `deriveBorrows` runs the chain up to `window`, the current one. With the cross-month
 * switch (`BORROW_CARRIES_ACROSS_MONTH`, default NO) the chain starts in the month before, so its last over carries in.
 * `currentSpentMicros`: what the caller already read for `window` itself; only the blocks before it are read then.
 */
export async function readWindowBorrow(input: Readonly<{
  ownerRef: string;
  window: PersonWindow;
  month: PersonWindow;
  currentSpentMicros?: number;
  spend: Pick<AskRoomSpend, "readOwnerSpentMicros" | "readOwnerSpentInRangesMicros">;
  allowance: PersonAllowanceSource;
  carriesAcrossMonth?: boolean;
}>): Promise<WindowBorrow> {
  const { ownerRef, window, month, spend, allowance } = input;
  if (window.scope !== "PERSON_DAY" && window.scope !== "PERSON_WEEK") throw new TypeError("ASK_ROOM_BORROW_SCOPE_INVALID");
  const scope = window.scope;
  const carries = input.carriesAcrossMonth ?? BORROW_CARRIES_ACROSS_MONTH;
  const sameScope = (windows: ReadonlyArray<PersonWindow>): PersonWindow | undefined => windows.find((entry) => entry.scope === scope);
  const limitAt = async (at: Date): Promise<number | null> => {
    try {
      return sameScope(await allowance.read(ownerRef, at))?.limitMicros ?? null;
    } catch {
      return null;
    }
  };
  type Block = Readonly<{ from: Date; to: Date; limitMicros: number }>;
  const tiled = tiledWindows(month.periodStart, month.resetsAt, scope)
    .filter((block) => block.start.getTime() <= window.periodStart.getTime());
  // A window that is not one of the month's blocks (never, from billing-core) starts a chain of its own.
  const current = tiled.some((block) => block.start.getTime() === window.periodStart.getTime())
    ? tiled : [Object.freeze({ start: window.periodStart, end: window.resetsAt })];
  // Read only when a block comes before the current one (the month's first day or week needs no limit but its own).
  const monthStartLimit = current.length > 1 ? await limitAt(month.periodStart) : window.limitMicros;
  const blocks: Block[] = [];
  for (const block of current) {
    const isCurrent = block.start.getTime() === window.periodStart.getTime();
    const limitMicros = isCurrent || monthStartLimit === window.limitMicros ? window.limitMicros
      : await limitAt(block.start) ?? window.limitMicros;
    blocks.push(Object.freeze({ from: block.start, to: isCurrent ? window.resetsAt : block.end, limitMicros }));
  }
  if (carries) {
    // The month before, read at its last instant: only when it tiles up to this month's start (the same anchor).
    const before = await allowance.read(ownerRef, new Date(month.periodStart.getTime() - 1)).catch(() => []);
    const previousMonth = before.find((entry) => entry.scope === "PERSON_MONTH");
    const previousLimit = sameScope(before)?.limitMicros;
    if (previousMonth !== undefined && previousLimit !== undefined
      && previousMonth.resetsAt.getTime() === month.periodStart.getTime()) {
      blocks.unshift(...tiledWindows(previousMonth.periodStart, previousMonth.resetsAt, scope)
        .map((block) => Object.freeze({ from: block.start, to: block.end, limitMicros: previousLimit })));
    }
  }
  // The current block is last; it is read only when the caller has not read it already. No block before it: none read.
  const known = input.currentSpentMicros;
  const ranges = (known === undefined ? blocks : blocks.slice(0, -1)).map((block) => Object.freeze({ from: block.from, to: block.to }));
  const read = ranges.length === 0 ? [] : spend.readOwnerSpentInRangesMicros !== undefined
    ? await spend.readOwnerSpentInRangesMicros(ownerRef, ranges, window.funding)
    : await Promise.all(ranges.map((range) => spend.readOwnerSpentMicros(ownerRef, range.from, range.to, window.funding, scope)));
  const used = known === undefined ? [...read] : [...read, known];
  if (used.length !== blocks.length) throw new TypeError("ASK_ROOM_BORROW_READ_INCONSISTENT");
  const chain = deriveBorrows(blocks.map((block, index) => Object.freeze({ limitMicros: block.limitMicros, usedMicros: used[index]! })));
  const nextStartsAt = window.resetsAt;
  return Object.freeze({
    scope,
    borrowedMicros: chain.borrowedMicros[chain.borrowedMicros.length - 1] ?? 0,
    overMicros: chain.overMicros,
    nextLimitMicros: window.limitMicros,
    nextStartsAt,
    notice: chain.overMicros > 0 && (carries || nextStartsAt.getTime() < month.resetsAt.getTime())
  });
}

/**
 * The borrow notice's runs (the money rule's point 3, "to finish the current task"): walking the window's charges oldest
 * first from what it started with (`borrowedMicros`), the part of each charge past the window's limit is that run's
 * borrow. Each run that borrowed, with its share of the next window (`borrowPercent`), in the order it first borrowed;
 * at most `limit` of them (the contract's 20).
 */
export function borrowersOf(input: Readonly<{
  charges: ReadonlyArray<Readonly<{ runId: string; chargeMicros: number }>>;
  startedAtMicros: number;
  limitMicros: number;
  nextLimitMicros: number;
  limit?: number;
}>): ReadonlyArray<Readonly<{ runId: string; overMicros: number; percent: number }>> {
  let used = input.startedAtMicros;
  const over = new Map<string, number>();
  for (const charge of input.charges) {
    const before = used;
    used += charge.chargeMicros;
    const past = Math.max(0, used - Math.max(before, input.limitMicros));
    if (past > 0) over.set(charge.runId, (over.get(charge.runId) ?? 0) + past);
  }
  return Object.freeze([...over.entries()].slice(0, input.limit ?? 20).map(([runId, overMicros]) => Object.freeze({
    runId, overMicros, percent: borrowPercent(overMicros, input.nextLimitMicros)
  })));
}

/** `waitsFor` as an optional member: present only when there is one. */
function waitsForOf(expected: Readonly<{ waitsFor?: WaitsFor }>): Readonly<{ waitsFor?: WaitsFor }> {
  return expected.waitsFor === undefined ? {} : { waitsFor: expected.waitsFor };
}

/** The entitlement a START pins its run to (billing on), read once. */
type PinnedEntitlement = Readonly<{ planId: PlanId; eventId: string }>;

/** Thrown inside a decision whose day turned while it waited for the lock; it never leaves this module. */
class DecisionDayTurned extends Error {}

/** The next whole minute: when a question that only waits for the waker starts (budget spec §2.7). */
function nextUtcMonth(now: Date): Date { return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)); }

export function nextWholeMinute(now: Date): Date {
  const minute = 60_000;
  return new Date(Math.floor(now.getTime() / minute) * minute + minute);
}

/** NV-48: what a hold records. PERSON_BUSY is the person's own wait, looked at again at the next tick. */
function holdWaitReason(hold: AdmissionHold, now: Date): WaitReason {
  return hold === "PERSON_BUSY"
    ? Object.freeze({ waitsFor: "PERSON" as const, personRecheckAt: nextWholeMinute(now) })
    : Object.freeze({ waitsFor: hold, personRecheckAt: null });
}

/** What the line's own reason says of a run that waits for AIs (`AIS_WAIT_RECHECK_MS`). */
function aisWaitReason(now: Date): WaitReason {
  return Object.freeze({ waitsFor: "PERSON" as const, personRecheckAt: new Date(now.getTime() + AIS_WAIT_RECHECK_MS) });
}

/** When the site's day resets: the next UTC midnight (V-28's day is a UTC day). */
export function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

/**
 * The settings class of a new ask (budget spec §2.5): its plan tier, composition
 * tier, the number of MODELS on the plan's roster (the panel it will be probed
 * for; a stored run counts its panel's models the same way, B2) and its depth.
 * V4 start step, Task 37: `paths`, the start's number of paths (a path debate's, 1 to 8), joins its shape class.
 */
export function runSettingsClassOfAsk(
  ask: Pick<AskRequest, "plan_tier" | "composition_budget_tier" | "depth_params">,
  previewConfig?: PreviewProviderTestConfig,
  shapePlan?: DebateShapePlanKey,
  paths?: number
): RunSettingsClass {
  const shape = runShapeClassOf(ask.depth_params, shapePlan ?? debateShapePlanKeyOf(null, ask.plan_tier), paths);
  // Debate shape: the optional member is built before the class so no conditional sits beside the roster pick.
  const shapeMember = shape === null ? {} : { shape };
  return Object.freeze({
    planTier: ask.plan_tier,
    compositionBudgetTier: ask.composition_budget_tier,
    makerCount: previewPlanTierRosters(validatePreviewProviderTestConfig(previewConfig),PLAN_TIER_ROSTERS)[ask.plan_tier].length,
    depth: ask.depth_params.depth,
    ...shapeMember
  });
}

/** A waiting run's class, from the columns it was asked with; a run with no plan tier is estimated as premium, the careful side. */
export function settingsClassOfWaitingRun(run: WaitingRun): RunSettingsClass {
  const planTier = run.planTier ?? "premium";
  const shape = waitingShapeClassOf(run.shapeSettings ?? null, debateShapePlanKeyOf(null, planTier));
  return Object.freeze({
    planTier,
    compositionBudgetTier: run.compositionBudgetTier,
    makerCount: run.makerCount,
    depth: run.depth,
    ...(shape === null ? {} : { shape })
  });
}

/**
 * Side-by-side spec §4 (0123 §4): a run superseded by its re-admission never starts. 0123's trigger on
 * core.run_wait_start refuses the start (23514, MESSAGE RUN_SUPERSEDED) when another release's waker wrote the edge
 * while this start waited for its lock; the waker reads it as the typed RUN_SUPERSEDED (the run is not its to start).
 */
async function markStartedUnlessSuperseded(line: AskRoomLine, tx: PoolClient, runId: string, at: Date): Promise<void> {
  try {
    await line.markStarted(tx, runId, at);
  } catch (error) {
    if (error instanceof Error && error.message === "RUN_SUPERSEDED" && (error as { code?: unknown }).code === "23514") {
      throw new TypedDomainError("RUN_SUPERSEDED", "A superseded run never starts: its re-admission runs instead");
    }
    throw error;
  }
}

export function accessOfWaitingRun(run: WaitingRun): RunOwnershipAccess {
  return run.ownerRef !== null
    ? Object.freeze({ ownerRef: run.ownerRef, legacyAskerId: null })
    : Object.freeze({ ownerRef: null, legacyAskerId: run.legacyAskerId });
}

function alreadyWaiting(evaluation: RoomEvaluation): AskAlreadyWaitingError {
  const oldest = evaluation.waiting[0];
  if (oldest === undefined) throw new TypeError("ASK_ROOM_WAITING_LINE_INCONSISTENT");
  return new AskAlreadyWaitingError(oldest.runId, evaluation.waits.waitsUntil, evaluation.waits.waitsFor ?? null);
}

/**
 * Paid plans P4-G (go-live row 31): how long one WAITING run's expected start is kept, at most. It is
 * never kept past the waker's next tick either (`nextWholeMinute`), when the run may start or its room
 * change. A debate page polls GET /v1/runs/{id}; without this every poll ran the estimator and the
 * room's reads again. A server-side window protects against any client, which a slower poll would not.
 */
const EXPECTED_START_KEEP_MS = 30_000;
/** The most runs whose expected start one process keeps; beyond it the oldest is dropped first. */
const EXPECTED_START_KEEP_RUNS = 4_096;

type KeptExpectedStart = Readonly<{ until: number; value: Promise<ExpectedStart | null> }>;

export class AskRoom implements AskRoomPort, AskRoomReader, AskWaitingLinePort {
  readonly #options: AskRoomOptions;
  readonly #clock: () => Date;
  /** P4-G: each WAITING run's expected start, per run, until its short window ends. */
  readonly #expectedStarts = new Map<string, KeptExpectedStart>();
  /** Why the decision on each open transaction would make its question wait; set and cleared by `decide`. */
  readonly #waitReasons = new WeakMap<PoolClient, WaitReason>();
  /** Beside it, on a decision whose question would wait for AIs. */
  readonly #aisWaits = new WeakMap<PoolClient, AisWait>();
  readonly #fundingDecisions = new WeakMap<PoolClient, Readonly<{ownerRef: string; basis: FundingBasis}>>();
  /** Side-by-side spec §13 (S10): the versions whose estimator fell back, each said once (content-free). */
  readonly #estimatorFallbacksSaid = new Set<number>();
  /** The expected figure's failures, each code said once (content-free). */
  readonly #expectedFailuresSaid = new Set<string>();

  constructor(options: AskRoomOptions) {
    for (const value of [options.dailyCeilingMicros, options.closeBasisPoints, options.waitingLinePerPerson]) {
      if (!Number.isSafeInteger(value) || value < 1) throw new TypeError("ASK_ROOM_OPTIONS_INVALID");
    }
    const cap = options.gate?.siteConcurrentDebates;
    if (cap !== undefined && (!Number.isSafeInteger(cap) || cap < 1)) throw new TypeError("ASK_ROOM_OPTIONS_INVALID");
    // NV-48: the person's share and its count come together, and the share is one of the site's places at least.
    const share = options.gate?.ownerConcurrentDebates;
    const count = options.gate?.ownerActiveDebates;
    if ((share === undefined) !== (count === undefined)
      || (share !== undefined && (!Number.isSafeInteger(share) || share < 1 || share > (cap as number)))) {
      throw new TypeError("ASK_ROOM_OPTIONS_INVALID");
    }
    // NV-43: the owner's day share is one micro at least, and the spend reads what it is measured from.
    const dayShare = options.ownerDayShareMicros;
    if (dayShare !== undefined && (!Number.isSafeInteger(dayShare) || dayShare < 1
      || typeof options.spend.readOwnerDaySpentMicros !== "function"
      || typeof options.spend.readOwnerLiveHoldsMicros !== "function")) {
      throw new TypeError("ASK_ROOM_OPTIONS_INVALID");
    }
    this.#options = options;
    this.#clock = options.clock ?? (() => new Date());
  }

  /**
   * Unlocked, first, before any vendor is probed: refuses only a question that
   * may not even wait, and otherwise hands back what it measured. The locked
   * `decide` measures again; this answer only informs, it never admits.
   */
  async precheck(question: RoomQuestion): Promise<RoomPreview> {
    const now = this.#clock();
    const evaluation = await this.#evaluate(question, now, null);
    const admission = evaluation.admission;
    if (admission.kind === "REFUSE_ALREADY_WAITING") throw alreadyWaiting(evaluation);
    return Object.freeze({
      admission,
      estimateMicros: evaluation.estimateMicros,
      now,
      personUses: evaluation.personUses,
      waitReason: evaluation.waitReason
    });
  }

  async decide<T>(question: RoomQuestion, apply: (context: RoomDecisionContext) => Promise<T>): Promise<T> {
    return this.#locked(question.access.ownerRef, async (tx, now) => {
      // Side-by-side C8: the site's cap and the release re-check, in the lock, on the decision's own transaction.
      const evaluation = await this.#evaluate(question, now, await this.#holdOf(tx, question));
      const admission = evaluation.admission;
      if (admission.kind === "REFUSE_ALREADY_WAITING") throw alreadyWaiting(evaluation);
      // A wait the hold alone decides is recorded as the hold (SITE_BUSY or SWITCHING), or (NV-48) for PERSON_BUSY as
      // the person's own wait, PERSON at the next tick; any other as measured.
      const waitsForAis = evaluation.waitsForAis;
      this.#waitReasons.set(tx, waitsForAis !== undefined ? aisWaitReason(now)
        : admission.kind === "WAIT" && admission.cause !== undefined ? holdWaitReason(admission.cause, now)
        : evaluation.waitReason);
      if (waitsForAis !== undefined) this.#aisWaits.set(tx, waitsForAis);
      const ownerRef = question.access.ownerRef;
      let teamFunded = false;
      if (ownerRef !== null && this.#options.entitlements !== null) {
        const basis = this.#options.funding === undefined ? this.#subscriptionBasis(await this.#options.entitlements.current(ownerRef, now))
          : await this.#options.funding.resolveAskFunding(ownerRef, now);
        if (question.fundingBasis !== undefined && !this.#sameFunding(question.fundingBasis, basis)) throw new TypedDomainError("RUN_FUNDING_BASIS_CONFLICT", "Funding changed before admission");
        this.#fundingDecisions.set(tx, {ownerRef, basis});
        teamFunded = basis.kind === "INTERNAL";
      }
      // The expected figure the question was measured with, and its shares as the room read shows them: none to a team-funded person.
      const expected = evaluation.expected === null ? {}
        : { expected: Object.freeze({ figure: evaluation.expected, share: teamFunded ? null : expectedShareShown(evaluation, evaluation.expected) }) };
      try {
        return await apply(Object.freeze({ admission, estimateMicros: evaluation.estimateMicros, now, tx, ...expected,
          ...(waitsForAis === undefined ? {} : { waitsForAis }) }));
      } finally {
        this.#waitReasons.delete(tx);
        this.#aisWaits.delete(tx);
        this.#fundingDecisions.delete(tx);
      }
    });
  }

  /**
   * The run's place in line AND why it waits (budget spec §2.3 rule 1), on the
   * decision's transaction. The reason is the one `decide` evaluated for this
   * very transaction, so it can never be another decision's; outside `decide`
   * there is none, and nothing is written.
   */
  async enterWait(tx: PoolClient, runId: string, at: Date): Promise<void> {
    const reason = this.#waitReasons.get(tx);
    if (reason === undefined) throw new TypeError("ASK_ROOM_WAIT_OUTSIDE_DECISION");
    const funding = this.#fundingDecisions.get(tx);
    if (funding !== undefined) await this.#pin(tx, runId, funding.ownerRef, funding.basis, at);
    await this.#options.line.enterWait(tx, runId, at);
    await this.#options.line.recordReason(tx, runId, Object.freeze({ ...reason, at }));
    const waitsForAis = this.#aisWaits.get(tx);
    if (waitsForAis !== undefined) await this.#recordAisWait(tx, runId, waitsForAis, at);
  }

  async #recordAisWait(tx: PoolClient, runId: string, waitsFor: AisWait | "REACHED", at: Date): Promise<void> {
    if (this.#options.line.recordAisWait === undefined) throw new TypeError("ASK_ROOM_AIS_WAIT_UNCOMPOSED");
    await this.#options.line.recordAisWait(tx, runId, waitsFor, at);
  }

  /**
   * A START's writes before its first job, on the decision's transaction: the
   * hold, and (billing on) the run's charge scope. The caller queues the first
   * job on the same transaction AFTER this, as its last statement.
   */
  async openStart(tx: PoolClient, input: Readonly<{
    runId: string;
    access: RunOwnershipAccess;
    heldMicros: number;
    now: Date;
  }>): Promise<void> {
    const entitlements = this.#options.entitlements;
    const ownerRef = input.access.ownerRef;
    const entitlement = entitlements === null || ownerRef === null ? null : await entitlements.current(ownerRef, input.now);
    const decided = this.#fundingDecisions.get(tx);
    const basis = decided?.basis ?? (this.#options.funding !== undefined && ownerRef !== null
      ? await this.#options.funding.resolveAskFunding(ownerRef,input.now) : null);
    await this.#openStartWith(tx, input, entitlement, basis);
  }

  /**
   * The expected figure the decision measured the question with, and its shares as the person was shown them, stored once for the
   * run on the decision's own transaction (0243), after its hold or its place in line. Nothing where the spend cannot store it.
   */
  async recordExpected(tx: PoolClient, runId: string, expected: ExpectedAtDecision): Promise<RunQuotaExpected | null> {
    const spend = this.#options.spend;
    if (spend.recordExpectedFigure === undefined) return null;
    const share = expected.share === null ? null : storedExpectedShareOf(expected.share);
    await spend.recordExpectedFigure(tx, { runId, figure: expected.figure, share });
    return share === null ? null : Object.freeze({ basis: expected.figure.basis, month_permille: share.monthPermille,
      month_low_permille: share.monthLowPermille, month_high_permille: share.monthHighPermille });
  }

  /**
   * A waiting run's expected start (budget spec §2.7), and why when no reset is what it waits for.
   * P4-G: computed at most once per run per short window (`EXPECTED_START_KEEP_MS`, and never past the
   * waker's next tick); reads inside the window, concurrent ones included, share that one computation.
   * A computation that fails is not kept.
   */
  expectedStart(runId: string): Promise<ExpectedStart | null> {
    const now = this.#clock();
    const instant = now.getTime();
    const kept = this.#expectedStarts.get(runId);
    if (kept !== undefined && instant < kept.until) return kept.value;
    this.#expectedStarts.delete(runId);
    if (this.#expectedStarts.size >= EXPECTED_START_KEEP_RUNS) {
      for (const [key, entry] of this.#expectedStarts) {
        if (entry.until <= instant) this.#expectedStarts.delete(key);
      }
      // Map iteration is insertion order: the oldest is dropped first.
      for (const key of this.#expectedStarts.keys()) {
        if (this.#expectedStarts.size < EXPECTED_START_KEEP_RUNS) break;
        this.#expectedStarts.delete(key);
      }
    }
    const entry: KeptExpectedStart = Object.freeze({
      until: Math.min(instant + EXPECTED_START_KEEP_MS, nextWholeMinute(now).getTime()),
      value: this.#computeExpectedStart(runId, now)
    });
    this.#expectedStarts.set(runId, entry);
    entry.value.catch(() => {
      if (this.#expectedStarts.get(runId) === entry) this.#expectedStarts.delete(runId);
    });
    return entry.value;
  }

  async #computeExpectedStart(runId: string, now: Date): Promise<ExpectedStart | null> {
    const run = await this.#options.line.readWaiting(runId);
    if (run === null) return null;
    if (run.waitsForAis !== undefined) {
      return Object.freeze({ waitsUntil: nextWholeMinute(now), scope: "SITE_DAY" as const, waitsForAis: run.waitsForAis });
    }
    // 0243: the high member the run was asked with, the room its start will hold; side-by-side spec §13 (S10): else the estimate at the
    // version the run was stamped with.
    const stored = await this.#options.spend.readExpectedHighMicros?.(this.#options.lockPool, run.runId) ?? null;
    const estimateMicros = stored !== null ? stored
      : await (await this.#estimatorFor(run.registerVersion)).estimateMicros(settingsClassOfWaitingRun(run));
    const { rooms } = await this.#measure(accessOfWaitingRun(run), estimateMicros, now, run.runId);
    const until = waitingUntil({ rooms, nextTickAt: nextWholeMinute(now) });
    return Object.freeze({ waitsUntil: until.waitsUntil, scope: until.worstScope, ...waitsForOf(until) });
  }

  /** GET /v1/asks/room: the admission's shape, deciding nothing and writing nothing. */
  async readRoom(question: RoomQuestion): Promise<AskRoomAnswer> {
    const now = this.#clock();
    // Side-by-side C8: no hold here, so a busy site or a switch never reads as a full room ("today's limit").
    const evaluation = await this.#evaluate(question, now, null);
    const ownerRef = question.access.ownerRef;
    const grant = this.#options.funding === undefined || ownerRef === null ? null : await this.#options.funding.readGrant(ownerRef,now);
    const planId = grant !== null || this.#options.entitlements === null || ownerRef === null ? null
      : (await this.#options.entitlements.current(ownerRef, now)).planId;
    const funding = grant === null ? {} : {funding: Object.freeze({kind:"INTERNAL" as const, expiresAt:grant.expiresAt})};
    // The expected figure plans a dig's web part and what follows it; only today's figure adds them on top.
    const digPartsMicros = grant === null && evaluation.expected === null
      ? await this.#digWebPartMicros(question) + await this.#digUpdatesPartMicros(question) : 0;
    const money = {
      ...(grant === null ? {
        ...moneyRuleMembers(question, evaluation, digPartsMicros),
        ...await this.#startShareByPaths(question, evaluation),
        ...await this.#digShareByPaths(question, evaluation),
        ...await this.#typicalShares(question, evaluation)
      } : {}),
      // Finding 22: the ready minutes are not money, so a grant's read says them too.
      ...await this.#startReadyByPaths(question)
    };
    const admission = evaluation.admission;
    switch (admission.kind) {
      case "REFUSE_ALREADY_WAITING":
        return Object.freeze({
          room: "ALREADY_WAITING" as const,
          scope: evaluation.waits.worstScope,
          resetsAt: evaluation.waits.waitsUntil,
          waitingRunRef: evaluation.waiting[0]?.runId ?? null,
          planId, ...funding,
          ...waitsForOf(evaluation.waits), ...money
        });
      case "WAIT": {
        // The money rule: new starts wait for the reset of a person window full on what was used (and borrowed).
        const blocked = evaluation.moneyRule && grant === null && admission.worstScope !== "SITE_DAY" && admission.waitsFor === undefined
          && evaluation.rooms.some((entry) => entry.scope === admission.worstScope && entry.room === "FULL");
        return Object.freeze({
          room: "FULL" as const, scope: admission.worstScope, resetsAt: admission.waitsUntil, waitingRunRef: null, planId, ...funding,
          ...waitsForOf(admission), ...money, ...(blocked ? { newStarts: "BLOCKED_UNTIL_RESET" as const } : {})
        });
      }
      case "START": {
        const scope = admission.worstScope;
        if (admission.worst === "FITS" || scope === null) {
          return Object.freeze({ room: "FITS" as const, scope: null, resetsAt: null, waitingRunRef: null, planId, ...funding, ...money });
        }
        return Object.freeze({
          room: "CLOSE" as const,
          scope,
          resetsAt: evaluation.rooms.find((entry) => entry.scope === scope)?.resetsAt ?? null,
          waitingRunRef: null,
          planId, ...funding, ...money,
          ...(grant === null && scope === "PERSON_MONTH" ? monthFitOf(evaluation, digPartsMicros) : {})
        });
      }
      default:
        return exhaustive(admission);
    }
  }

  /**
   * The money rule (W3-2): whether the person's month has room again for a debate paused at its wall — what was spent in
   * it is below its limit less the reserve kept inside it. No personal month (billing off, local mode): room.
   */
  async monthHasRoom(ownerRef: string, now: Date = this.#clock()): Promise<boolean> {
    const month = (await this.#options.personAllowance.read(ownerRef, now)).find((window) => window.scope === "PERSON_MONTH");
    if (month === undefined) return true;
    const spent = await this.#options.spend.readOwnerSpentMicros(ownerRef, month.periodStart, month.resetsAt, month.funding, month.scope);
    return spent < startLimitMicros(month);
  }

  /** B7b: one page (a hundred at most) of the runs worth trying this tick, oldest first, after the cursor. */
  wakeCandidates(input: Readonly<{ after: WaitingRunCursor | null; everyPerson: boolean; waitsForAis?: boolean }>): Promise<ReadonlyArray<WaitingRun>> {
    const pageSize = 100;
    return this.#options.line.wakeCandidates({
      now: this.#clock(), after: input.after, limit: pageSize, everyPerson: input.everyPerson,
      ...(input.waitsForAis === true ? { waitsForAis: true } : {})
    });
  }

  /** 0294: one page of the runs that wait for AIs, oldest first, after the cursor; none where the line keeps no such wait. */
  async aisCandidates(input: Readonly<{ after: WaitingRunCursor | null }>): Promise<ReadonlyArray<WaitingRun>> {
    const pageSize = 100;
    return await this.#options.line.aisCandidates?.({ after: input.after, limit: pageSize }) ?? Object.freeze([]);
  }

  /**
   * B7b — START ONE WAITING RUN if the room now holds it: under the same two
   * locks an ask takes, at an instant read under them, re-checked as still
   * waiting, evaluated as an admission over the site's day and its owner's
   * windows (it IS the line, so the line cannot hold it back). With billing on,
   * the owner's plan NOW is read once: a premium run is never started for a
   * person now on Free (PLAN_CHANGED, nothing written); otherwise that same
   * entitlement is the one the run is pinned to. A start writes its hold, its
   * charge scope and its start mark, then queues its first job on the same
   * transaction, LAST (see `withSpendDecisionLock`): all of it commits, or none.
   * A run that does not fit gets a fresh reason when it changed or is a person's.
   * Side-by-side C8 (with a gate): a release that is not current starts nothing and writes nothing (SWITCHING), asked
   * before anything else; a run the room would START while the site runs its cap of debates is held back (SITE_BUSY,
   * its reason appended only when it was not already SITE_BUSY).
   * NV-48 (security audit run 3): before the site's count, a START for an owner who already has their share of the
   * site's places live is held back (PERSON_FULL), and this run and every other of the owner's runs still in line are
   * recorded PERSON afresh, looked at again at the next tick.
   * NV-43 (security audit run 3): with billing off, an owner whose share of the site's day is FULL is left in line
   * (PERSON_FULL), and this run and every other of the owner's runs still in line are recorded afresh with the same
   * PERSON reason (`#recordOwnerLineAfresh`, the helper NV-48's block uses).
   * Side-by-side spec §13 "The API re-checks at admission" (Task S11): the same first question also needs this release
   * to have passed the version the start would run on (`startVersion`); not passed is SWITCHING too, and the waker's
   * tick stops there (ruling R11).
   * Side-by-side spec §13 (C14, Task S13; rulings R48, R49): with a gate that reads the activation pointer, the active
   * version is read FIRST, on this START transaction (`gate.activeSettingsVersion`), never at a tick and never cached. A
   * run whose version is not the active one is re-admitted exactly as a run another release admitted (below): it never
   * starts on its own stamp, whatever its release. So `startVersion` is the active version for a run that starts on its
   * own row, the planned version for a READMIT (whose plan must name the active version, else NEEDS_READMISSION again),
   * and nothing (the release alone) for phase one and ASK_AGAIN — a FAIL verdict on a version that is no longer active
   * stops no tick, and a run stamped with the site version while the active version cannot be loaded is not started on
   * the site version (its re-admission keeps its place: `#startReadmitted`).
   *
   * Side-by-side spec §4, O3 (Q1 → a); INTERFACE run_supersession — THE TWO-PHASE RULE (with a gate). A run another
   * release admitted (`run.releaseKey` is not this release's), or (S13) one stamped with a version that is not the
   * active one, never starts on its own row: no code, setting or prompt of another release may touch it (O1), and a
   * debate started after an activation runs on the active version (C14). Each step below writes nothing unless it says
   * so.
   *   1. SWITCHING, then still waiting, its funding and PLAN_CHANGED: as for any run.
   *   2. Phase one (no `readmission`): it is measured with its old settings-class estimate; a START the cap allows
   *      answers NEEDS_READMISSION, with that measure (`preview`: the person's room for the plan's picker), and
   *      anything else answers as for any run. The waker then plans the re-admission outside every lock (the only
   *      place a probe may run) and comes back with the plan, under the owner's lease.
   *   3. ASK_AGAIN: a START answers ASK_AGAIN (the waker closes the old run); anything else as for any run.
   *   4. READMIT: measured with the plan's hold (the picker's figure, else the estimate of the plan's settings class at
   *      the plan's version, `Readmission.registerVersion`: S13). A plan made for another billing plan than the one read
   *      under this lock, or (S13) on a version that is not the active one read under it, is NEEDS_READMISSION again. On a START
   *      the cap allows: `createRun()` (the new run's row, committed), then on this transaction the supersession edge
   *      (old → new, READMITTED), the new run's hold and charge scope (pinned to the old run's funding), and the new
   *      run's first job LAST. All of it commits, or none of it: a failure leaves the new row with no edge, no hold
   *      and no job, which the waker records FAILED (RUN_SETUP_FAILED:READMISSION); the old run keeps its place.
   *   5. HAND_OVER (0279): measured and held as the run's own start, on the figure and the version it was asked with. On a
   *      START the cap allows, the run moves to this release and its start in line is written (`startInRelease`, one
   *      statement), then its hold and its first job LAST, all on this transaction: the SAME run starts, so everything
   *      stored about it is there, and one that does not start was never moved.
   * A dig (0279) is asked for its place first: one whose public debate or private copy is gone answers DIG_PLACE_GONE and
   * never starts, whichever release admitted it. And a dig this release admitted itself starts on its own version though
   * another is active now: 0143 records a move between releases only, and a new run would not be that dig. Once this release
   * no longer passes that version, it can never start here: at the START it would have had, it answers ASK_AGAIN.
   * Without a gate (every room before C8, and every test that builds none) no release is compared: today's start.
   *
   * 0294, `ais`: whether its AIs can be reached, as the waker found it before it asked. A run the windows and the site's day would start,
   * and whose AIs are BUSY, waits for them (WAITS_FOR_AIS), whichever reason it waited for until now and whichever release admitted it, so
   * nothing about it is asked of any AI. So does one whose start would be a TRY while another start from the line is still out: every start
   * takes this lock, so the tries of one minute, of two processes or after a restart, are never two. When they are GONE from this release a debate is re-admitted as one another release admitted (step
   * 2), and a dig is closed (ASK_AGAIN). A run that waited for AIs and is held back by anything else from here on waits for that, and no
   * longer for AIs. Absent (nobody looked): the run is treated as before 0294.
   */
  async startWaiting<T>(
    run: WaitingRun, enqueue: (tx: PoolClient, runId: string) => Promise<T>, readmission?: Readmission, ais?: AisStanding
  ): Promise<WaitingStart<T>> {
    const access = accessOfWaitingRun(run);
    const gate = this.#options.gate;
    const readmit = readmission?.plan.kind === "READMIT" ? readmission.plan : null;
    const handOver = readmission?.plan.kind === "HAND_OVER" ? readmission.plan : null;
    return this.#locked(run.ownerRef, async (tx, now): Promise<WaitingStart<T>> => {
      // Side-by-side spec §13 (C14, Task S13): the active version, read on THIS transaction before anything else, so the
      // version compare and the re-check below see the same pointer as the start they decide.
      const active = gate?.activeSettingsVersion === undefined ? undefined : await gate.activeSettingsVersion(tx);
      const digPlace = await this.#options.line.readWaitingDig?.(tx, run.runId) ?? null;
      // No new run may take its place: it starts as this run, on the version it has, or is closed.
      const sameRun = digPlace !== null || run.backInLine === true;
      // Never started as it stands: another release admitted it, or (S13) its version is not the active one, which moves no such run.
      const stale = gate !== undefined && (run.releaseKey !== gate.releaseKey
        || (!sameRun && (ais === "GONE" || (active !== undefined && run.registerVersion !== active))));
      // S13: a READMIT planned on a version that is no longer the active one plans again (step 4). Final fix wave S4: so
      // does an ASK_AGAIN decided on one (any re-admission naming its version): "please ask again" is never said on a
      // version that is no longer active, whose choices the person might still have.
      // (A READMIT without a version is moved, as before S4; an ASK_AGAIN only when it names one.)
      const planMoved = active !== undefined && readmission !== undefined
        && (readmit !== null || handOver !== null || readmission.registerVersion !== undefined) && readmission.registerVersion !== active;
      // Side-by-side spec §13 (Task S11, S13): the version this start would run on — the run's own stamp (the active
      // version, when the pointer is read), or a re-admission's new one. Phase one of a stale run starts nothing (its old
      // version is not this start's to pass), and neither does an ASK_AGAIN plan or a moved plan: the release alone.
      const startVersion = readmit !== null || handOver !== null ? (planMoved ? undefined : readmission?.registerVersion)
        : readmission === undefined && !stale ? run.registerVersion : undefined;
      let versionGone = false;
      if (gate !== undefined && !(await gate.ownReleaseIsCurrent(tx, startVersion))) {
        // Only such a run starts on a version that is not the active one (above). When this release no longer passes that version, it can
        // never start here: it is measured as any run and then closed (`versionGone`, below), never SWITCHING, which would end the
        // waker's whole pass at every look.
        const ownOlderVersion = readmission === undefined && sameRun && active !== undefined && startVersion !== undefined && startVersion !== active;
        if (!ownOlderVersion || !(await gate.ownReleaseIsCurrent(tx))) return Object.freeze({ kind: "SWITCHING" as const });
        versionGone = true;
      }
      if (!(await this.#options.line.isWaiting(tx, run.runId))) return Object.freeze({ kind: "GONE" as const });
      if (digPlace !== null && digPlace !== "OPEN") return Object.freeze({ kind: "DIG_PLACE_GONE" as const, place: digPlace });
      const basis = await this.#options.entitlements?.readRunFundingBasis?.(run.runId) ?? null;
      if (basis?.kind === "INTERNAL") {
        if (this.#options.funding === undefined) throw new TypedDomainError("INTERNAL_FUNDING_UNAVAILABLE", "The pinned internal funding consumer is unavailable");
        try { await this.#options.funding.assertProviderFundingAdmission(run.runId,now); }
        catch(error){
          let state:InternalRunFundingState;
          try{state=await this.#options.funding.readRunFundingState(run.runId);}catch{throw error;}
          if(["EXPIRED","REVOKED","REPLACED","ERASED"].includes(state))return Object.freeze({kind:"FUNDING_FAILED" as const});
          if(state==="HELD"){
            await this.#options.line.recordReason(tx,run.runId,{waitsFor:"PERSON",personRecheckAt:nextWholeMinute(now),at:now});
            if (run.waitsForAis !== undefined) await this.#recordAisWait(tx, run.runId, "REACHED", now);
            return Object.freeze({kind:"ACCOUNT_HELD" as const});
          }
          throw error;
        }
      }
      const entitlement = basis?.kind === "INTERNAL" ? null : await this.#entitlementOf(run.ownerRef, now);
      if (entitlement !== null && this.#tierOf(entitlement.planId) === "free" && (run.planTier ?? "premium") === "premium") {
        return Object.freeze({ kind: "PLAN_CHANGED" as const });
      }
      const planId = entitlement?.planId ?? null;
      // Side-by-side C11, step 4: the plan was made for the billing plan read in phase one; another one now plans again.
      // S13: so does a plan made on a version that is no longer the active one (an activation between plan and START).
      const planned = readmit ?? handOver;
      if ((planned !== null && planId !== planned.planId) || planMoved) return Object.freeze({ kind: "NEEDS_READMISSION" as const, planId });
      // RULINGS-R2 Q-11: the hold is B2's estimate for the run's settings class; the
      // waker never re-picks the run's models (a known limit, bounded by B9's wall).
      // Side-by-side spec §13 (S10): at the version the run was stamped with (its own per-run cap).
      // Side-by-side C11: a re-admission is a new admission, measured with its plan's own hold (step 4). S13: else with
      // the estimator of the version the new run is admitted on (the active one), as an ask on it is estimated.
      // 0243: a run asked with an expected figure starts holding its high member, as an ask that starts at once holds it.
      const stored = readmit === null ? await this.#options.spend.readExpectedHighMicros?.(tx, run.runId) ?? null : null;
      const estimateMicros = stored !== null ? stored : readmit === null
        ? await (await this.#estimatorFor(run.registerVersion)).estimateMicros(settingsClassOfWaitingRun(run))
        : readmit.holdMicros ?? await (await this.#estimatorFor(readmission?.registerVersion)).estimateMicros(readmit.settingsClass);
      const { rooms, personUses, waitReason, ownerShareFull } = await this.#measure(access, estimateMicros, now, run.runId);
      const admission = decideAdmission({
        rooms,
        siteLineBlocking: false,
        personWaitingCount: 0,
        waitingLinePerPerson: this.#options.waitingLinePerPerson,
        nextTickAt: nextWholeMinute(now)
      });
      const reachedAis = async (): Promise<void> => {
        if (run.waitsForAis !== undefined) await this.#recordAisWait(tx, run.runId, "REACHED", now);
      };
      if (admission.kind !== "START") {
        await reachedAis();
        // NV-43: billing off, the owner's day share is FULL. Every run of the person measures the same PERSON reason
        // (FULL does not depend on the estimate; the recheck only on the person's own spend), so all of them are recorded
        // afresh, as NV-48 does for PERSON_BUSY. Billing-on PERSON waits stay per run (runs can be pinned to different
        // funding).
        if (ownerShareFull && run.ownerRef !== null) {
          await this.#recordOwnerLineAfresh(tx, run.runId, run.ownerRef, Object.freeze({ ...waitReason, at: now }));
        } else if (waitReason.waitsFor === "PERSON" || run.waitsFor !== "SITE") {
          // A still-SITE run writes nothing; any change, or a person's run measured again, is appended.
          await this.#options.line.recordReason(tx, run.runId, Object.freeze({ ...waitReason, at: now }));
        }
        const siteFull = rooms.some((entry) => entry.scope === "SITE_DAY" && entry.room === "FULL");
        return Object.freeze({ kind: siteFull ? "SITE_FULL" as const : "PERSON_FULL" as const });
      }
      if (ais === "NOT_LOOKED") return Object.freeze({ kind: "LOOK_AT_AIS" as const });
      if (ais === "BUSY" || (ais === "TRY" && (await this.#options.line.startsOut?.(tx, now) ?? 0) > 0)) {
        await this.#options.line.recordReason(tx, run.runId, Object.freeze({ ...aisWaitReason(now), at: now }));
        await this.#recordAisWait(tx, run.runId, run.waitsForAis ?? "BUSY", now);
        return Object.freeze({ kind: "WAITS_FOR_AIS" as const });
      }
      // NV-48: a person at their share of the site's places waits for their own debates. This run AND every other run
      // of the person still in line are recorded afresh as PERSON on this transaction: the waker reaches one run per
      // person per tick (index.ts `persons`), and a skipped run whose recheck instant has passed would hold the whole
      // line (siteLineBlocking). Asked before the site count, as in `#holdOf`. (A START of one of the person's runs
      // still skips the others that tick, so with `waiting_line_per_person` of 2 or more the line can be held for up
      // to a minute.)
      if (gate !== undefined && run.ownerRef !== null && await this.#personIsBusy(tx, gate, run.ownerRef)) {
        const reason = Object.freeze({ ...holdWaitReason("PERSON_BUSY", now), at: now });
        await reachedAis();
        await this.#recordOwnerLineAfresh(tx, run.runId, run.ownerRef, reason);
        return Object.freeze({ kind: "PERSON_FULL" as const });
      }
      if (gate !== undefined && await this.#siteIsBusy(tx, gate)) {
        await reachedAis();
        if (run.waitsFor !== "SITE_BUSY") {
          await this.#options.line.recordReason(tx, run.runId, Object.freeze({ waitsFor: "SITE_BUSY" as const, personRecheckAt: null, at: now }));
        }
        return Object.freeze({ kind: "SITE_BUSY" as const });
      }
      // Side-by-side C11, steps 2-4: a START the cap allows, for a run another release admitted. C11 review: with the
      // room as measured here, so the plan's picker can step down to fit the person's windows.
      if (readmission === undefined && stale) {
        const preview: RoomPreview = Object.freeze({ admission, estimateMicros, now, personUses, waitReason });
        return Object.freeze({ kind: "NEEDS_READMISSION" as const, planId, preview, ...(sameRun ? { sameRun: true as const } : {}) });
      }
      // The settings it was asked with are no longer offered: closed as a choice that is gone, at the moment it would have started, so
      // it uses nothing, its person can ask again, and it does not stay at the head of everybody's line.
      if (versionGone || readmission?.plan.kind === "ASK_AGAIN" || (readmission === undefined && ais === "GONE" && sameRun)) return Object.freeze({ kind: "ASK_AGAIN" as const });
      if (readmission !== undefined && readmit !== null) {
        const newRunId = await readmission.createRun();
        await recordRunSupersession(tx, { oldRunId: run.runId, newRunId });
        await this.#openStartWith(tx, { runId: newRunId, access, heldMicros: estimateMicros, now }, entitlement, basis);
        const value = await enqueue(tx, newRunId);
        return Object.freeze({ kind: "STARTED" as const, runId: newRunId, value });
      }
      if (handOver !== null) {
        const toRegisterVersion = readmission?.registerVersion;
        if (gate === undefined || toRegisterVersion === undefined || this.#options.line.startInRelease === undefined) {
          throw new TypeError("ASK_ROOM_HAND_OVER_UNCOMPOSED");
        }
        const moved = run.backInLine === true ? await this.#startReturned(tx, run.runId, now, { releaseKey: gate.releaseKey, registerVersion: toRegisterVersion })
          : await this.#options.line.startInRelease(tx, { runId: run.runId, at: now, toReleaseKey: gate.releaseKey, toRegisterVersion });
        // Nothing was written: the run left the line, or a switch or an activation came in between; its place is untouched.
        if (moved === "NOT_WAITING") return Object.freeze({ kind: "GONE" as const });
        if (moved !== "STARTED") return Object.freeze({ kind: "SWITCHING" as const });
        await this.#openStartWith(tx, { runId: run.runId, access, heldMicros: estimateMicros, now, held: run.backInLine === true }, entitlement, basis);
        const value = await enqueue(tx, run.runId);
        return Object.freeze({ kind: "STARTED" as const, runId: run.runId, value });
      }
      if (run.backInLine === true) {
        if (await this.#startReturned(tx, run.runId, now, null) !== "STARTED") return Object.freeze({ kind: "GONE" as const });
        const value = await enqueue(tx, run.runId);
        return Object.freeze({ kind: "STARTED" as const, runId: run.runId, value });
      }
      await this.#openStartWith(tx, { runId: run.runId, access, heldMicros: estimateMicros, now }, entitlement, basis);
      await markStartedUnlessSuperseded(this.#options.line, tx, run.runId, now);
      const value = await enqueue(tx, run.runId);
      return Object.freeze({ kind: "STARTED" as const, runId: run.runId, value });
    });
  }

  /** Billing on and an owner's run: the entitlement in force at `now`, read once; null otherwise. */
  async #entitlementOf(ownerRef: string | null, now: Date): Promise<PinnedEntitlement | null> {
    const entitlements = this.#options.entitlements;
    if (entitlements === null || ownerRef === null) return null;
    return entitlements.current(ownerRef, now);
  }

  /** The plan's tier (B4a's billingPlans row), or null while billing is off. */
  #tierOf(planId: PlanId): "free" | "premium" | null {
    const plans = this.#options.billingPlans ?? null;
    return plans === null ? null : planById(plans, planId).tier;
  }

  /**
   * The two locks for the day of a FRESH clock read, and the decision's instant
   * read again UNDER them. A decision that queued for the lock across midnight
   * would otherwise measure and write the old day while another holds the new
   * day's key; when the day turned while it waited, its transaction (which wrote
   * nothing yet) rolls back and the locks are taken for the new day.
   */
  async #locked<T>(ownerRef: string | null, use: (tx: PoolClient, now: Date) => Promise<T>): Promise<T> {
    // A day turns at most once while one decision waits; a third try never comes in practice.
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const day = costEnvelopeDay(this.#clock());
      try {
        return await withSpendDecisionLock(this.#options.lockPool, { day, ownerRef }, async (tx) => {
          const now = this.#clock();
          if (costEnvelopeDay(now) !== day) throw new DecisionDayTurned();
          return use(tx, now);
        });
      } catch (error) {
        if (!(error instanceof DecisionDayTurned)) throw error;
      }
    }
    throw new TypedDomainError("ASK_ROOM_DAY_UNSETTLED", "The site's day kept turning while a decision waited");
  }

  /** 0294: such a run has its hold, and what pays for it, since it first started. */
  async #startReturned(tx: PoolClient, runId: string, at: Date, to: Readonly<{ releaseKey: string; registerVersion: number }> | null): Promise<WaitingStartInRelease> {
    if (this.#options.line.startReturned === undefined) throw new TypeError("ASK_ROOM_RETURN_UNCOMPOSED");
    return this.#options.line.startReturned(tx, { runId, at, to });
  }

  /** The hold, then (billing on, an owner's run) the charge scope, pinned to the ONE entitlement it was given. */
  async #openStartWith(tx: PoolClient, input: Readonly<{
    runId: string;
    access: RunOwnershipAccess;
    heldMicros: number;
    now: Date;
    /** It holds since an earlier start. */
    held?: boolean;
  }>, entitlement: PinnedEntitlement | null, basis: FundingBasis | null = null): Promise<void> {
    if (input.held !== true) await this.#options.spend.openHold(tx, { runId: input.runId, heldMicros: input.heldMicros });
    const entitlements = this.#options.entitlements;
    const ownerRef = input.access.ownerRef;
    if (entitlements === null || ownerRef === null) return;
    if (await entitlements.readRunFundingBasis?.(input.runId) !== null && entitlements.readRunFundingBasis !== undefined) return;
    if (basis !== null) { await this.#pin(tx,input.runId,ownerRef,basis,input.now); return; }
    if (entitlement === null) return;
    await entitlements.recordRunChargeScope(tx, {
      runId: input.runId,
      ownerRef,
      planId: entitlement.planId,
      entitlementEventId: entitlement.eventId,
      admittedAt: input.now
    });
  }

  #subscriptionBasis(entitlement: PinnedEntitlement): FundingBasis { return {kind:"SUBSCRIPTION",planId:entitlement.planId,entitlementEventId:entitlement.eventId}; }
  #sameFunding(left: FundingBasis, right: FundingBasis): boolean {
    return left.kind === right.kind && (left.kind === "SUBSCRIPTION" || (right.kind === "INTERNAL" && left.grantId === right.grantId && left.grantEventId === right.grantEventId));
  }
  async #pin(tx: PoolClient, runId: string, ownerRef: string, basis: FundingBasis, admittedAt: Date): Promise<void> {
    if (this.#options.entitlements === null) throw new TypedDomainError("RUN_FUNDING_BASIS_INVALID", "Funding pin persistence is unavailable");
    await this.#options.entitlements.recordRunChargeScope(tx,{runId,ownerRef,basis,admittedAt});
  }

  /**
   * Side-by-side C8: what holds every new question back right now, read on the decision's transaction: SWITCHING when
   * this release is not current (the count is then not needed), SITE_BUSY at the site's cap, null otherwise or with no
   * gate.
   * Side-by-side spec §13 "The API re-checks at admission" (Task S11): covers an ask in flight across an activation or a
   * switch and the 1 s pointer cache; the current release's waker starts it within a tick, re-admitted under O3 (S13).
   * The release check also asks, once and on this transaction, whether this release has passed the question's version
   * (`registerVersion`); not passed is SWITCHING: the ask waits in line, no charge, no hold, no error to the person. A
   * question whose version this API could not load (`settingsUnavailable`, ruling R47) is SWITCHING without a query.
   * NV-48 (security audit run 3): after the release check and before the site's count, PERSON_BUSY when the asker
   * already has their share of the site's places live (`#personIsBusy`), so a person at their share is never recorded
   * SITE_BUSY, which would hold every later asker back.
   */
  async #holdOf(tx: PoolClient, question: RoomQuestion): Promise<AdmissionHold | null> {
    if (question.settingsUnavailable === true) return "SWITCHING";
    const gate = this.#options.gate;
    if (gate === undefined) return null;
    if (!(await gate.ownReleaseIsCurrent(tx, question.registerVersion))) return "SWITCHING";
    if (await this.#personIsBusy(tx, gate, question.access.ownerRef)) return "PERSON_BUSY";
    return await this.#siteIsBusy(tx, gate) ? "SITE_BUSY" : null;
  }

  /**
   * The carry-on's look before each dig: whether one more debate of this person could start now, by places alone: the person
   * under their share of the site's places and the site under its own. Unlocked and on no decision's transaction, so it only
   * informs: the dig step's locked decision counts again and may still put the dig in line. True with no gate.
   */
  async hasFreePlace(ownerRef: string): Promise<boolean> {
    const gate = this.#options.gate;
    if (gate === undefined) return true;
    const pool = this.#options.lockPool;
    if (gate.ownerActiveDebates !== undefined && gate.ownerConcurrentDebates !== undefined
      && await gate.ownerActiveDebates(pool, ownerRef) >= gate.ownerConcurrentDebates) return false;
    return await gate.activeDebates(pool) < gate.siteConcurrentDebates;
  }

  /**
   * V4 start step, Task 56 (the carry-on's stop-early rule): a dig's whole share of today, the same sum the room read shows as the
   * dig's share (`readRoom`): the question's estimate at its own version, plus the dig's web part and the updates that follow it.
   * Deciding nothing and writing nothing; never the bare estimate `precheck` answers.
   */
  async digShareMicros(question: RoomQuestion): Promise<number> {
    const paths = ownPathsOf(question);
    const expected = paths === null ? null : await this.#expectedFor(question, paths);
    if (expected !== null) return expected.highMicros;
    const estimateMicros = await (await this.#estimatorFor(question.registerVersion)).estimateMicros(question.settingsClass);
    return estimateMicros + await this.#digWebPartMicros(question) + await this.#digUpdatesPartMicros(question);
  }

  /**
   * R22 decision 9: a dig's web part for the share shown before it, 0 for a question, for Free (which never searches) and with
   * no web prices. Only the line reads it: the room is still measured by `estimateMicros`, so it holds and walls nothing more.
   * The end game, stage 2, Task 28b: a dig of a path debate that will read its own examples adds that reading, as its counts beside it do.
   */
  async #digWebPartMicros(question: RoomQuestion): Promise<number> {
    if (question.dig === undefined || question.settingsClass.planTier === "free") return 0;
    const estimator = await this.#estimatorFor(question.registerVersion);
    const picks = Math.max(question.dig.picks ?? 1, 1);
    const { paths } = question.dig;
    const { depth, shape } = question.settingsClass;
    // A dig argues as many paths as it may look into at most, however many places were picked.
    const ownExamples = paths?.ownExamples !== true || paths.web === null || shape === undefined ? 0
      : ownExamplesMicrosOf(estimator, { depth: paths.web, paths: Math.min(picks, paths.maxPaths), origin: "DIG" }, { depth, shape });
    return (estimator.digWebPartMicros?.({ depth: question.dig.mode === "thorough" ? "THOROUGH" : "QUICK", digPicks: picks }) ?? 0) + ownExamples;
  }

  /**
   * The owner's ruling (31 Oct): a dig's share assumes its rewrite, the climb from its level (`level - 1` paths above, a page that names no level
   * reads as one) and the main answer's update, on Free as on paid. Only the line reads it; 0 for a question and with no web prices.
   */
  async #digUpdatesPartMicros(question: RoomQuestion): Promise<number> {
    if (question.dig === undefined) return 0;
    const estimator = await this.#estimatorFor(question.registerVersion);
    return estimator.digUpdatesPartMicros?.({ level: question.dig.level ?? 1, free: question.settingsClass.planTier === "free" }) ?? 0;
  }

  /**
   * V4 start step, Task 38: the share of today for each path count, 1 to `start.maxPaths`, on a new question's read with a
   * start (never a dig's; the caller asks only without an internal grant), under the money rule, for a shaped class: each
   * count's estimate (the class with that many paths, at the question's own version) plus, with a web depth, its web part
   * (`pathsWebPartMicros`; 0 when the estimator cannot say). One estimate per count, in turn. Only the line reads it: the
   * room is measured, held and walled by the question's own class alone. Nothing otherwise.
   */
  async #startShareByPaths(question: RoomQuestion, evaluation: RoomEvaluation): Promise<Pick<AskRoomAnswer, "startShareByPaths">> {
    const start = question.start;
    const shape = question.settingsClass.shape;
    if (start === undefined || question.dig !== undefined || !evaluation.moneyRule || shape === undefined) return {};
    const today = todayOf(evaluation);
    if (today === undefined) return {};
    const estimator = await this.#estimatorFor(question.registerVersion);
    const shares: number[] = [];
    for (let paths = 1; paths <= start.maxPaths; paths += 1) {
      // The expected figure's high member for that width where it answers: its plan holds the web part already.
      const expected = await this.#expectedFor(question, paths);
      if (expected !== null) {
        shares.push(wholeSharePercent(expected.highMicros, today.limitMicros));
        continue;
      }
      const arguing = await estimator.estimateMicros(Object.freeze({ ...question.settingsClass, shape: Object.freeze({ ...shape, paths }) }));
      const web = start.web === null ? 0 : estimator.pathsWebPartMicros?.({ depth: start.web, paths,
        ...(start.result === true ? { ownExamples: { depth: question.settingsClass.depth, shape } } : {}) }) ?? 0;
      shares.push(wholeSharePercent(arguing + web, today.limitMicros));
    }
    return { startShareByPaths: Object.freeze(shares) };
  }

  /**
   * V4 start step, Task 79b (owner answer Q19 of 4 Nov: "a dig's share follows a combine"; spec 2026-11-03 §4.4): a path debate's dig's
   * share of today for each path count, 1 to `dig.paths.maxPaths`, under the money rule, for a shaped class: each count's estimate
   * (the dig's class with that many paths, at its own version), plus, with a web depth, its web part from a dig's origin
   * (`pathsWebPartMicros` with origin DIG, as the dig's receipt counts it; 0 when the estimator cannot say), plus what follows a dig
   * (the owner's ruling of 31 Oct, the same part today's `digSharePercent` counts), as a whole share (`wholeSharePercent`, Task 38's
   * rule, so one path less always shows). One estimate per count, in turn. Only the line reads it: the room is measured, held and
   * walled by the dig's own class alone. Nothing otherwise (an R22 dig, a new question).
   */
  async #digShareByPaths(question: RoomQuestion, evaluation: RoomEvaluation): Promise<Pick<AskRoomAnswer, "digShareByPaths">> {
    const paths = question.dig?.paths;
    const shape = question.settingsClass.shape;
    if (paths === undefined || !evaluation.moneyRule || shape === undefined) return {};
    const today = todayOf(evaluation);
    if (today === undefined) return {};
    const estimator = await this.#estimatorFor(question.registerVersion);
    const updates = await this.#digUpdatesPartMicros(question);
    const shares: number[] = [];
    for (let count = 1; count <= paths.maxPaths; count += 1) {
      // The expected figure's high member for that width where it answers: its plan holds the web part and what follows a dig.
      const expected = await this.#expectedFor(question, count);
      if (expected !== null) {
        shares.push(wholeSharePercent(expected.highMicros, today.limitMicros));
        continue;
      }
      const arguing = await estimator.estimateMicros(Object.freeze({ ...question.settingsClass, shape: Object.freeze({ ...shape, paths: count }) }));
      const web = paths.web === null ? 0 : estimator.pathsWebPartMicros?.({ depth: paths.web, paths: count, origin: "DIG",
        ...(paths.ownExamples === true ? { ownExamples: { depth: question.settingsClass.depth, shape } } : {}) }) ?? 0;
      shares.push(wholeSharePercent(arguing + web + updates, today.limitMicros));
    }
    return { digShareByPaths: Object.freeze(shares) };
  }

  /**
   * The typical shares of a room read, beside today's shares and under their conditions: the money rule, a window to show them
   * of (the person's day, or Free's month) and the person's month. The class is the question's plan tier and depth, whether it
   * searches the web (a start's or a path debate's dig's web depth; else, for a new question, its own class's web part, and for
   * a dig, a paid plan), and whether it is a dig. The question's own figure is for its own paths (a dig's, its picks; one
   * without, one); with a start's or a path debate's dig's widths, each path count's too. Nothing when the typical estimator
   * cannot be had or cannot answer: the page then shows today's line.
   */
  async #typicalShares(question: RoomQuestion, evaluation: RoomEvaluation): Promise<Pick<AskRoomAnswer,
    "startTypicalShare" | "digTypicalShare" | "startTypicalShareByPaths" | "digTypicalShareByPaths">> {
    const monthMicros = evaluation.quotaLimits.monthMicros;
    if (!evaluation.moneyRule || todayOf(evaluation) === undefined || monthMicros === null || monthMicros < 1) return {};
    if (evaluation.expected !== null) return this.#expectedShares(question, evaluation, evaluation.expected);
    const estimator = await this.#typicalEstimatorFor(question.registerVersion);
    if (estimator === null) return {};
    const dayMicros = evaluation.quotaLimits.dayMicros;
    const limits = Object.freeze({ monthMicros, dayMicros: dayMicros !== null && dayMicros >= 1 ? dayMicros : null });
    const { planTier, depth, shape } = question.settingsClass;
    const dig = question.dig;
    const start = question.start;
    const web = dig !== undefined
      ? dig.paths !== undefined ? dig.paths.web !== null : planTier !== "free"
      : start !== undefined ? start.web !== null : question.settingsClass.web !== undefined;
    const runClass: TypicalRunClass = Object.freeze({ planTier, depth, web, origin: dig === undefined ? "START" as const : "DIG" as const });
    const shareFor = async (paths: number): Promise<TypicalShare> => typicalShareOf(await estimator.typicalCostMicros(runClass, paths), limits);
    const byPaths = async (maxPaths: number): Promise<readonly TypicalShare[]> => {
      const shares: TypicalShare[] = [];
      for (let paths = 1; paths <= maxPaths; paths += 1) shares.push(await shareFor(paths));
      return Object.freeze(shares);
    };
    try {
      if (dig === undefined) {
        const own = await shareFor(shape?.paths ?? 1);
        const widths = start !== undefined && shape !== undefined ? { startTypicalShareByPaths: await byPaths(start.maxPaths) } : {};
        return { startTypicalShare: own, ...widths };
      }
      const own = await shareFor(Math.max(dig.picks ?? 1, 1));
      const widths = dig.paths !== undefined && shape !== undefined ? { digTypicalShareByPaths: await byPaths(dig.paths.maxPaths) } : {};
      return { digTypicalShare: own, ...widths };
    } catch (error) {
      console.error(JSON.stringify({ kind: "DEBATEAI_TYPICAL_SHARE", code: "TYPICAL_SHARE_UNAVAILABLE",
        cause: error instanceof TypeError ? error.message : "UNTYPED" }));
      return {};
    }
  }

  /**
   * The typical shares from the expected figure: the question's own (measured at its own width by the evaluation) and, with a start's
   * or a path debate's dig's widths, each width's, each with its low member and its basis. A width it cannot answer for leaves the
   * widths out (the page then shows the question's own sentence).
   */
  async #expectedShares(question: RoomQuestion, evaluation: RoomEvaluation, own: ExpectedFigure): Promise<Pick<AskRoomAnswer,
    "startTypicalShare" | "digTypicalShare" | "startTypicalShareByPaths" | "digTypicalShareByPaths">> {
    const limits = expectedLimitsOf(evaluation);
    if (limits === null) return {};
    const byPaths = async (maxPaths: number): Promise<readonly TypicalShare[] | null> => {
      const shares: TypicalShare[] = [];
      for (let paths = 1; paths <= maxPaths; paths += 1) {
        const figure = await this.#expectedFor(question, paths);
        if (figure === null) return null;
        shares.push(expectedShareOf(figure, limits));
      }
      return Object.freeze(shares);
    };
    const share = expectedShareOf(own, limits);
    const shape = question.settingsClass.shape;
    if (question.dig === undefined) {
      const widths = question.start === undefined || shape === undefined ? null : await byPaths(question.start.maxPaths);
      return { startTypicalShare: share, ...(widths === null ? {} : { startTypicalShareByPaths: widths }) };
    }
    const maxPaths = question.dig.paths?.maxPaths;
    const widths = maxPaths === undefined || shape === undefined ? null : await byPaths(maxPaths);
    return { digTypicalShare: share, ...(widths === null ? {} : { digTypicalShareByPaths: widths }) };
  }

  /**
   * Finding 22 (design C, 14 Dec 2026): how long a debate of each width usually takes until its answer is ready, 1 to `start.maxPaths`,
   * on a new question's read with a start and a shaped class (never a dig's), each width's question planned as the expected figure
   * plans it (`expectedQuestionOf`). A width it cannot say is null; nothing at all when no width is measured, the version has no
   * estimator for it, or a read fails (said once per process and code, as the expected figure's).
   */
  async #startReadyByPaths(question: RoomQuestion): Promise<Pick<AskRoomAnswer, "startReadyByPaths">> {
    const start = question.start;
    if (start === undefined || question.dig !== undefined || question.settingsClass.shape === undefined
      || this.#options.expectedEstimatorFor === undefined) return {};
    try {
      const estimator = await this.#options.expectedEstimatorFor(question.registerVersion);
      if (estimator === null || estimator.ready === undefined) return {};
      const minutes: (ReadyMinutesFigure | null)[] = [];
      for (let paths = 1; paths <= start.maxPaths; paths += 1) {
        const asked = expectedQuestionOf(question, paths);
        minutes.push(asked === null ? null : await estimator.ready(asked));
      }
      return minutes.some((figure) => figure !== null) ? { startReadyByPaths: Object.freeze(minutes) } : {};
    } catch (error) {
      const cause = error instanceof TypeError || error instanceof TypedDomainError ? error.message : "UNTYPED";
      if (!this.#expectedFailuresSaid.has(`READY:${cause}`)) {
        this.#expectedFailuresSaid.add(`READY:${cause}`);
        console.error(JSON.stringify({ kind: "DEBATEAI_READY_MINUTES", code: "READY_MINUTES_UNAVAILABLE", cause }));
      }
      return {};
    }
  }

  /**
   * The expected figure of `question` at `paths` paths, or null: no expected estimator for its version, a question it cannot plan,
   * or a read that failed (said once per process and code; the room then measures with today's figure).
   */
  async #expectedFor(question: RoomQuestion, paths: number | null): Promise<ExpectedFigure | null> {
    if (paths === null || this.#options.expectedEstimatorFor === undefined) return null;
    const asked = expectedQuestionOf(question, paths);
    if (asked === null) return null;
    try {
      const estimator = await this.#options.expectedEstimatorFor(question.registerVersion);
      return estimator === null ? null : await estimator.expected(asked);
    } catch (error) {
      const cause = error instanceof TypeError || error instanceof TypedDomainError ? error.message : "UNTYPED";
      if (!this.#expectedFailuresSaid.has(cause)) {
        this.#expectedFailuresSaid.add(cause);
        console.error(JSON.stringify({ kind: "DEBATEAI_EXPECTED_FIGURE", code: "EXPECTED_FIGURE_UNAVAILABLE", cause }));
      }
      return null;
    }
  }

  /** The typical estimator of a settings version, or null when the room has none or it cannot be had. */
  async #typicalEstimatorFor(version: number | undefined): Promise<TypicalCostEstimator | null> {
    const typicalFor = this.#options.typicalEstimatorFor;
    if (typicalFor === undefined) return null;
    try {
      return await typicalFor(version);
    } catch {
      return null;
    }
  }

  /** The site's live debates at its cap, counted under `SITE_CONCURRENT_DEBATES_LOCK` on the decision's own transaction. */
  async #siteIsBusy(tx: PoolClient, gate: AskAdmissionGate): Promise<boolean> {
    await tx.query(SITE_CONCURRENT_DEBATES_LOCK);
    return await gate.activeDebates(tx) >= gate.siteConcurrentDebates;
  }

  /** NV-48: the person already has their share of the site's places live, read on the decision's own transaction. */
  async #personIsBusy(tx: PoolClient, gate: AskAdmissionGate, ownerRef: string | null): Promise<boolean> {
    if (ownerRef === null || gate.ownerActiveDebates === undefined || gate.ownerConcurrentDebates === undefined) return false;
    return await gate.ownerActiveDebates(tx, ownerRef) >= gate.ownerConcurrentDebates;
  }

  /**
   * NV-48 + NV-43: records `reason` for `runId` and for every other run of the same person still in line, on `tx`.
   * The waker reaches one run per person per tick; a skipped run whose recheck instant has passed would hold the
   * whole line (siteLineBlocking).
   */
  async #recordOwnerLineAfresh(
    tx: PoolClient, runId: string, ownerRef: string, reason: WaitReason & Readonly<{ at: Date }>
  ): Promise<void> {
    await this.#options.line.recordReason(tx, runId, reason);
    for (const other of await this.#options.line.waitingForOwner(ownerRef)) {
      if (other.runId !== runId && other.waitsForAis === undefined) await this.#options.line.recordReason(tx, other.runId, reason);
    }
  }

  /**
   * Side-by-side spec §13 (S10): the estimator of a settings version — `estimatorFor`'s, or the room's own without a
   * version or without `estimatorFor`. A version whose estimator cannot be had (a version this release cannot load:
   * another release's waiting run) is estimated with the room's own, said once per version (the loader's settings code,
   * or UNTYPED for a database or untyped failure; ruling R31's rule): an estimate never refuses an ask or strands a run.
   */
  async #estimatorFor(version: number | undefined): Promise<CostEstimator> {
    const estimatorFor = this.#options.estimatorFor;
    if (version === undefined || estimatorFor === undefined) return this.#options.estimator;
    try {
      return await estimatorFor(version);
    } catch (error) {
      if (!this.#estimatorFallbacksSaid.has(version)) {
        this.#estimatorFallbacksSaid.add(version);
        console.error(JSON.stringify({
          kind: "DEBATEAI_ADMISSION_SETTINGS", code: "ADMISSION_ESTIMATOR_FALLBACK", version,
          // Final fix wave S14: an owner-typed detail is printed only when plainly not a secret.
          cause: journalSettingsCode(settingsRefusalCode(error) ?? "UNTYPED")
        }));
      }
      return this.#options.estimator;
    }
  }

  async #evaluate(question: RoomQuestion, now: Date, hold: AdmissionHold | null): Promise<RoomEvaluation> {
    // The expected figure's high member at the question's own width where it answers (precheck, the locked decision and the room
    // read alike); else, side-by-side spec §13 (S10), the question's own version's estimate.
    const expected = await this.#expectedFor(question, ownPathsOf(question));
    const estimateMicros = expected !== null ? expected.highMicros
      : await (await this.#estimatorFor(question.registerVersion)).estimateMicros(question.settingsClass);
    const { rooms, personUses, waitReason, moneyRule, quotaLimits } = await this.#measure(question.access, estimateMicros, now);
    // What waits for AIs (0294) holds nobody back and is no person's one waiting question.
    const allWaiting = await this.#waitingOf(question.access);
    const waiting = allWaiting.filter((run) => run.waitsForAis === undefined);
    const nextTickAt = nextWholeMinute(now);
    if (question.waitsForAis !== undefined && !rooms.some((entry) => entry.room === "FULL")) {
      if (allWaiting.length >= WAITING_FOR_AIS_PER_PERSON) throw new AskWaitingLimitError();
      const until = waitingUntil({ rooms, nextTickAt });
      return Object.freeze({
        admission: Object.freeze({ kind: "WAIT" as const, waitsUntil: until.waitsUntil, worstScope: until.worstScope }),
        expected, rooms, personUses, waitReason, moneyRule, quotaLimits, estimateMicros, waiting, waits: until, waitsForAis: question.waitsForAis
      });
    }
    // A FULL scope already makes this question wait; the line cannot change that.
    // Otherwise the line is asked one question, whatever its length (§2.3 rule 1).
    const siteLineBlocking = rooms.some((entry) => entry.room === "FULL")
      ? false
      : await this.#options.line.siteLineBlocking(now);
    const admission = decideAdmission({
      rooms,
      siteLineBlocking,
      personWaitingCount: waiting.length,
      waitingLinePerPerson: this.#options.waitingLinePerPerson,
      nextTickAt,
      hold
    });
    return Object.freeze({
      admission, expected, rooms, personUses, waitReason, moneyRule, quotaLimits, estimateMicros, waiting, waits: waitingUntil({ rooms, nextTickAt })
    });
  }

  /**
   * The site's day, then each of the person's windows: used = spend in the
   * window + the person's counted holds (the same holds against every window).
   * And why a question so measured would wait: PERSON whenever a person window
   * is FULL (a full site makes every new question wait by itself, so the run is
   * the person's), looked at again when the latest window full on SPEND alone
   * resets — or at the next tick when only the person's own live holds fill
   * them, since those end with the person's running debate, not at a reset;
   * SITE otherwise. A window FULL with the holds but not on spend alone is
   * marked `fullOnOwnHolds` (Important 1): the expected start is then the next
   * tick, by the same rule, and the answers say the person's own debates are
   * what the question waits for.
   * The money rule (owner, 31 Oct; W3-2), on billingPlans v4 windows only: no worst-case hold — the person's counted
   * holds are not added (a question starts when the windows have room; its estimate is only shown); a day or week is
   * measured with what running work borrowed into it (`readWindowBorrow`); the month against its limit less the
   * final-answer reserve kept inside it (`startLimitMicros`). A FULL window so measured is FULL on spend: new starts
   * wait for its reset.
   * NV-43 (security audit run 3): an owner with NO window (billing off) is
   * measured against their share of the site's day instead (`ownerDayShareMicros`),
   * one more room, PERSON_DAY, resetting at the next UTC midnight, by the same
   * rules (`ownerShareFull` says it is FULL). It is not one of `personUses`.
   */
  async #measure(access: RunOwnershipAccess, estimateMicros: number, now: Date, runId?: string): Promise<RoomMeasure> {
    const day = costEnvelopeDay(now);
    const [daySpent, siteHolds] = await Promise.all([
      this.#options.spend.readDaySpentMicros(day),
      this.#options.spend.readSiteCountedHoldsMicros(day)
    ]);
    const rooms: ScopeRoom[] = [Object.freeze({
      scope: "SITE_DAY" as const,
      room: decideRoom({
        usedMicros: daySpent + siteHolds,
        estimateMicros,
        limitMicros: this.#options.dailyCeilingMicros,
        closeBasisPoints: this.#options.closeBasisPoints
      }),
      resetsAt: nextUtcMidnight(now)
    })];
    const personUses: RoomWindowUse[] = [];
    let personFull = false;
    let ownerShareFull = false;
    let fullOnSpendUntil: Date | null = null;
    const ownerRef = access.ownerRef;
    const pinned = runId === undefined ? null : await this.#options.entitlements?.readRunFundingBasis?.(runId) ?? null;
    const windows = ownerRef === null ? [] : runId !== undefined && pinned === null && this.#options.funding !== undefined
      ? await this.#options.funding.readSubscriptionWindows(ownerRef,now)
      : await this.#options.personAllowance.read(ownerRef, now, runId === undefined ? undefined : {runId});
    const moneyRule = windows.some(isMoneyRuleWindow);
    if (ownerRef !== null && windows.length > 0) {
      const holds = moneyRule ? 0 : await this.#options.spend.readOwnerCountedHoldsMicros(ownerRef, windows[0]?.funding);
      const month = windows.find((window) => window.scope === "PERSON_MONTH") ?? null;
      for (const window of windows) {
        const spent = await this.#options.spend.readOwnerSpentMicros(ownerRef, window.periodStart, window.resetsAt, window.funding, window.scope);
        const borrowed = window.borrows === true && month !== null
          ? (await readWindowBorrow({ ownerRef, window, month, currentSpentMicros: spent, spend: this.#options.spend,
            allowance: this.#options.personAllowance })).borrowedMicros
          : 0;
        const limitMicros = moneyRule ? startLimitMicros(window) : window.limitMicros;
        const usedMicros = spent + borrowed + holds;
        const room = decideRoom({
          usedMicros,
          estimateMicros,
          limitMicros,
          closeBasisPoints: window.closeBasisPoints
        });
        const fullOnSpend = spent + borrowed >= limitMicros;
        if (room === "FULL") {
          personFull = true;
          if (fullOnSpend && (fullOnSpendUntil === null || window.resetsAt.getTime() > fullOnSpendUntil.getTime())) {
            fullOnSpendUntil = window.resetsAt;
          }
        }
        personUses.push(Object.freeze({
          scope: window.scope,
          limitMicros,
          usedMicros,
          resetsAt: window.resetsAt,
          closeBasisPoints: window.closeBasisPoints
        }));
        rooms.push(Object.freeze({
          scope: window.scope,
          room,
          resetsAt: window.resetsAt,
          ...(room === "FULL" && !fullOnSpend ? { fullOnOwnHolds: true } : {})
        }));
      }
    }
    // Decisions 14 and 24: a funded question also needs room in the team's month, the ceiling over every grant. Its own grant's windows
    // above still apply; whichever is full names the wait. No limit set: no room. A limit can be raised at any time, so the line looks again
    // at the next tick, not at the month's reset.
    if (windows[0]?.funding?.kind === "INTERNAL" && this.#options.funding !== undefined) {
      const team = await this.#options.funding.readTeamRoom?.(estimateMicros) ?? "NOT_SET";
      const room = team === "FITS" ? "FITS" as const : "FULL" as const;
      if (room === "FULL") personFull = true;
      rooms.push(Object.freeze({ scope: "TEAM_MONTH" as const, room, resetsAt: nextUtcMonth(now) }));
    }
    // NV-43 (security audit run 3): with no window of their own (billing off), the owner's RUN+STORY spend charged today
    // plus their live runs' unspent holds, against their share of the site's day. FULL is their own wait (PERSON), as
    // for a window: until UTC midnight when full on spend alone, else at the next tick (`fullOnOwnHolds`). Not pushed
    // onto `personUses`: the picker keeps planning such asks for the site alone; the share is an admission gate.
    const dayShare = this.#options.ownerDayShareMicros;
    const spend = this.#options.spend;
    if (ownerRef !== null && windows.length === 0 && dayShare !== undefined
      && spend.readOwnerDaySpentMicros !== undefined && spend.readOwnerLiveHoldsMicros !== undefined) {
      const [spentToday, liveHolds] = await Promise.all([
        spend.readOwnerDaySpentMicros(ownerRef, day),
        spend.readOwnerLiveHoldsMicros(ownerRef)
      ]);
      const room = decideRoom({
        usedMicros: spentToday + liveHolds,
        estimateMicros,
        limitMicros: dayShare,
        closeBasisPoints: this.#options.closeBasisPoints
      });
      const fullOnSpend = spentToday >= dayShare;
      const resetsAt = nextUtcMidnight(now);
      if (room === "FULL") {
        personFull = true;
        ownerShareFull = true;
        if (fullOnSpend && (fullOnSpendUntil === null || resetsAt.getTime() > fullOnSpendUntil.getTime())) {
          fullOnSpendUntil = resetsAt;
        }
      }
      rooms.push(Object.freeze({
        scope: "PERSON_DAY" as const,
        room,
        resetsAt,
        ...(room === "FULL" && !fullOnSpend ? { fullOnOwnHolds: true } : {})
      }));
    }
    const waitReason: WaitReason = personFull
      ? Object.freeze({ waitsFor: "PERSON" as const, personRecheckAt: fullOnSpendUntil ?? nextWholeMinute(now) })
      : Object.freeze({ waitsFor: "SITE" as const, personRecheckAt: null });
    return Object.freeze({
      rooms: Object.freeze(rooms), personUses: Object.freeze(personUses), waitReason, moneyRule, ownerShareFull,
      quotaLimits: Object.freeze({
        monthMicros: windows.find((window) => window.scope === "PERSON_MONTH")?.limitMicros ?? null,
        dayMicros: windows.find((window) => window.scope === "PERSON_DAY")?.limitMicros ?? null
      })
    });
  }

  async readPersonPool(ownerRef: string, now: Date): Promise<Readonly<{ empty: boolean; funding: FundingBasis | null }>> {
    const { full, funding, teamFull } = await this.#personWindows(ownerRef, now);
    return Object.freeze({ empty: full.length > 0 || teamFull, funding });
  }

  /**
   * Migration 0257: when the person's pool, as `readPersonPool` reads it, has room again: the latest end among the windows that are full
   * now. Null when it is not full, or when a team's month holds it (when that month ends is not known here).
   */
  async readPersonRoomBackAt(ownerRef: string, now: Date): Promise<Date | null> {
    const { full, teamFull } = await this.#personWindows(ownerRef, now);
    if (teamFull || full.length === 0) return null;
    return new Date(Math.max(...full.map((window) => window.resetsAt.getTime())));
  }

  /** The person's windows that are full now, their funding, and whether a funded person's team month is full (or has no limit set). */
  async #personWindows(ownerRef: string, now: Date) {
    const windows = await this.#options.personAllowance.read(ownerRef, now);
    const moneyRule = windows.some(isMoneyRuleWindow);
    const month = windows.find((window) => window.scope === "PERSON_MONTH") ?? null;
    const full: typeof windows[number][] = [];
    for (const window of windows) {
      const spent = await this.#options.spend.readOwnerSpentMicros(ownerRef, window.periodStart, window.resetsAt, window.funding, window.scope);
      const borrowed = window.borrows === true && month !== null
        ? (await readWindowBorrow({ ownerRef, window, month, currentSpentMicros: spent, spend: this.#options.spend,
          allowance: this.#options.personAllowance })).borrowedMicros
        : 0;
      if (spent + borrowed >= (moneyRule ? startLimitMicros(window) : window.limitMicros)) full.push(window);
    }
    const funding = windows[0]?.funding ?? null;
    // Decisions 14, 24 and 29: a funded person also spends the team's month. Full (or no limit set): no call, no questions, and the person carries on.
    const teamFull = funding?.kind === "INTERNAL" && this.#options.funding !== undefined
      && await this.#options.funding.readTeamRoom?.(1) !== "FITS";
    return { full, funding, teamFull };
  }

  #waitingOf(access: RunOwnershipAccess): Promise<ReadonlyArray<WaitingRunRef>> {
    if (access.ownerRef !== null) return this.#options.line.waitingForOwner(access.ownerRef);
    if (access.legacyAskerId === null) throw new TypeError("ASK_ROOM_ACCESS_INVALID");
    return this.#options.line.waitingForLegacyAsker(access.legacyAskerId);
  }
}
