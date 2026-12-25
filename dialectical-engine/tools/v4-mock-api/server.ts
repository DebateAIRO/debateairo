/*
 * A small local MOCK of the DebateAIRO V3 API, so the website (apps/ui) can be click-tested without the real API,
 * database or AIs. Start it from the repository's dialectical-engine folder (see README.md):
 *
 *   node_modules/.bin/tsx tools/v4-mock-api/server.ts
 *
 * Every JSON body it sends is checked against the website's own contract schemas (packages/contract) — all seeded
 * bodies once at startup (a bad shape stops the start), and every body again just before it is sent.
 *
 * Plan 2026-10-30-dig-model-revision.md, task W2-7: it also plays the new dig model (rewritten paths, the verdict on the
 * person's point of view, a dig trail three levels down; rewrite-seed.ts) and the money rule (a debate paused at the month
 * wall with Continue, a usage read that borrowed from tomorrow, a room where new starts wait for the reset).
 *
 * Owner's screen review (3 Nov 2026): a running dig's steps and checked findings (draft GET /v1/runs/{id}/progress, switch
 * live=ON; live-seed.ts) and the played climb of the seeded level-3 dig up to the first debate (switch climb=PLAY; climb-seed.ts).
 *
 * stdout: one JSON line at start ({"mock":"ready",...}) and one JSON line per posted ask ({"mock":"ask",...}).
 * stderr: one line per request ("[mock] GET /v1/session 200"); MOCK_QUIET=1 hides them.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  askedEndGameOf, createSeed, END_GAME_FAILED, END_GAME_SCENES, endGameAnswerPart, endGameFailedRunPart, endGameSceneInvestigation, openPointCardOf, openPointOfAnswer, publicPageWithPlaces, publicPointAnswer, UNCHECKED_MODES, uncheckedBody, withoutPlaces, type UncheckedMode,
  SEED_NODE_IDS, STORY_CHANGE_TEXT, type StoryStatus
} from "./seed.js";
import {
  answerDraftProblems, answerIndexDraftProblems, contractOrDraft, DraftAskParentSchema, DraftDigSuggestionSchema, DraftInvestigationSchema, DraftMonthPauseSchema, DraftNodeWebSchema,
  DraftRunQuotaUsedSchema,
  DraftRoomPartSchema, DraftRoomQueryPartSchema, DraftRunContinuedSchema, DraftRunContinueRefusedSchema, DraftRunContinueRequestSchema,
  DraftRunStartedAtSchema, DraftUsageBorrowsSchema, splitAsk, splitRoomQuery, stripAnswer, stripNode, stripRoom,
  stripAnswerIndex, stripRun, stripUsage, type DraftAskParent
} from "./web-draft.js";
import {
  ARABIC_RUN, borrowNotice, DEEPEST_DIG, DIG_ANSWERS, DIG_RUNS, mainAnswerAt, monthPause, PATH_REWRITES, rootOpenNow, servedReportVersion, RUN_PAUSED, SEEDED_NEW_DIGS
} from "./rewrite-seed.js";
import type { WebCase } from "./web-seed.js";
import type { AnswerMainAnswer, MainAnswerVersion } from "../../packages/contract/src/web.js";
import { deleteMock, DELETE_MODES, type DeleteAnswer } from "./delete-mock.js";
import { PUBLISH_OUTCOMES, publicationReviewOf, publishAnswer, publishPublishes, type PublishOutcome } from "./publish-mock.js";
import { BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, priceCurrencyFor, type PlanId } from "../../packages/register/src/billing-plans.js";
import { COUNTRY_POLICY_DEPLOYMENT_REGISTER_ROW, countryPolicyFromValue, countryRule } from "../../packages/register/src/country-policy.js";
import { quadernoPricingFromKeyFile, type QuadernoPriced } from "./quaderno-tax.js";
import {
  contributionOf, contributionRewriteOf, mockFlagStateOf, PUBLIC_DIG_SUGGESTIONS, PUBLIC_MODES, PUBLIC_PAGE_REFS, PUBLIC_PAGES, PUBLIC_REF, PUBLIC_STATES, seedLanguagePages, seedPublicDebates, visibilityOf,
  writtenReport, type PublicPage,
  publicDigRowPart, publicPageAfterCorrection, type PublicMode, type PublicState
} from "./public-seed.js";
import { KEPT_OFF_MODES, ON_OFF, REFUSAL_MODES, reasonOfMode, withMockRefusals, type KeptOffMode, type OnOff, type RefusalMode } from "./refusal-reasons.js";
import { createDigCheckMock, DIG_CHECK_SCENES, DIG_CHECK_SENDS, digCheckNothingNewReadOf, digCheckSamples } from "./dig-check-seed.js";
import { COPY_RUNS, createPrivateCopyMock, PRIVATE_COPY_LISTS, PRIVATE_COPY_SCENES, PRIVATE_COPY_STARTS, privateCopySamples } from "./private-copy-seed.js";
import { digProgressAt, DraftDigProgressSchema, LIVE_MODES, type LiveMode } from "./live-seed.js";
import { controlLiveLine, LIVE_LINE_TOKEN_HEADER, LiveLineStandIn, sendLiveLine } from "./live-line.js";
import { climbAt, CLIMB_MODES, CLIMB_STEP_MS, type ClimbParts } from "./climb-seed.js";
import { FAILED_DIGS, FAILED_DIGS_PARENT, mockContinueStep, RUN_FAILED_KEEPS_FAILING, RUN_FAILED_SET_ASIDE, RUN_FAILED_SOME } from "./failed-seed.js";
import { windowsForPlan } from "./plan-windows.js";
import { SAME_COMPANY_MODES, sameCompanyBody, type SameCompanyMode } from "./same-company.js";
import { mockRunCalls, mockRunTotals } from "./calls-seed.js";
import { CARD_DIG, CARD_DIG_ANSWER, cardDigParentPart } from "./card-dig-seed.js";
import {
  forgetBeforeStart, mockAsksOnce, mockStartPurposeLines, mockWritten, routeStartStep, setStartRoomScene, setStartStepLogging, startAskPersonalRefusal, startAskRefusal, startRoomReadOutcome, startRoomScene, startSettingsVersion, startStepCounters,
  startStepRoomPart, startStepSelfCheck, startStepUsedPercent, START_ROOM_SCENES
} from "./start-step.js";
import {
  MOCK_SAVED_SWITCH, holdSavedQuestion, removeSavedQuestionAtStart, returnSavedQuestion, routeSavedQuestions, savedQuestionCounters, savedQuestionSamples, savedQuestionsKept,
  savedQuestionsScene, setSavedQuestionsLogging, setSavedQuestionsScene
} from "./saved-questions.js";
import { routeStaff, setRightNowScene } from "./staff-seed.js";
import { RIGHT_NOW_SCENES } from "./right-now-seed.js";
import { gatesPage } from "./gates-seed.js";
import { DIG_STALE_AT, DIG_STALE_SCENES, stalePageOf, staleRefusalOf, type DigStaleAt, type DigStaleScene } from "./stale-page.js";
import { DIG_BRIEF_SCENES, mockCandidatePaths, mockDigBrief, mockDigBriefAnswer, serverMadePlaceRefusal, type DigBriefScene } from "./dig-brief.js";
import {
  EMAIL_CODES_STATES, markSignedIn, NEW_PASSKEY_SCENES, passkeyAfterSignInSamples, passkeyRouteReadsBody, passkeyScenes, routePasskeyAfterSignIn,
  RECOVERY_CODES_STATES, sessionOf, setEmailCodes, setNewPasskeyScene, setRecoveryCodes, takeGrant
} from "./passkey-after-sign-in.js";
import { publicList, publicVoteCounters, publicVoteSamples, routePublicVotes, setPublicVotesLogging, voteCountOf } from "./public-votes.js";
import { ownerPublicChangesOf, pageWithoutOpenPoints } from "../../apps/api/src/public-tree.js";
import {
  mockAnswerCarryOn, mockAnswerPathsPart, mockFirstClosingLeft, mockPathRunMs, mockPathRunOf, mockPathRunSamples, mockPathRunSelfCheck,
  mockReportRefusal, mockRunPathsPart, type MockPathRun
} from "./branches.js";

// ---------------------------------------------------------------------------------------------------------------
// Find the repository (no machine path is written here): MOCK_ENGINE_DIR, else the dialectical-engine folder this file
// sits in (tools/v4-mock-api), else the folder we were started from or one of its parents.
// ---------------------------------------------------------------------------------------------------------------

const CONTRACT_ENTRY = join("packages", "contract", "generated", "client.ts");
const FIXTURE_ENTRY = join("apps", "ui", "lib", "v3", "storyFixture.ts");

function isEngine(dir: string): boolean {
  return existsSync(join(dir, CONTRACT_ENTRY)) && existsSync(join(dir, FIXTURE_ENTRY));
}

function findEngineDir(): string {
  const override = process.env.MOCK_ENGINE_DIR?.trim();
  if (override !== undefined && override.length > 0) {
    const dir = resolve(override);
    if (isEngine(dir)) return dir;
    throw new Error(`MOCK_ENGINE_DIR_INVALID: ${dir} holds no ${CONTRACT_ENTRY} and ${FIXTURE_ENTRY}`);
  }
  const home = resolve(import.meta.dirname, "..", "..");
  if (isEngine(home)) return home;
  let dir = process.cwd();
  for (;;) {
    if (isEngine(dir)) return dir;
    if (isEngine(join(dir, "dialectical-engine"))) return join(dir, "dialectical-engine");
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(
    "MOCK_ENGINE_DIR_NOT_FOUND: start the mock from inside the repository's dialectical-engine folder, or set MOCK_ENGINE_DIR to it"
  );
}

const ENGINE_DIR = findEngineDir();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const C: any = await import(pathToFileURL(join(ENGINE_DIR, CONTRACT_ENTRY)).href);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const F: any = await import(pathToFileURL(join(ENGINE_DIR, FIXTURE_ENTRY)).href);
const seed = createSeed(F);

// ---------------------------------------------------------------------------------------------------------------
// Settings (environment, and live via GET /__mock/set)
// ---------------------------------------------------------------------------------------------------------------

/**
 * BLOCKED is a mock switch: a FULL day with the DRAFT reserve word BLOCKED ("blocked until {reset}"); today's contract reads FULL.
 * WAIT_RESET (W2-7, money rule): a FULL day whose new starts wait for the reset (`new_starts`); running work goes on.
 */
const ROOM_MODES = ["FITS", "CLOSE", "FULL", "ALREADY_WAITING", "BLOCKED", "WAIT_RESET"] as const;
type RoomMode = (typeof ROOM_MODES)[number];
const ASK_MODES = ["AUTO", "ACCEPT", "WAITING", "ALREADY_WAITING", "LANGUAGE_CHOICE", "ONE_COMPANY", "AIS_BUSY"] as const;
type AskMode = (typeof ASK_MODES)[number];
/** The person's plan: Plus (paid, the web step runs) or Free (never searches). */
const PLAN_MODES = ["PLUS", "FREE"] as const;
type PlanMode = (typeof PLAN_MODES)[number];
/** W2-7 (money rule): the usage read as today (NORMAL), or after running work borrowed from tomorrow (BORROWED). */
const USAGE_MODES = ["NORMAL", "BORROWED"] as const;
type UsageMode = (typeof USAGE_MODES)[number];
/** W2-7 (money rule): the paused debate waits for the month reset (UNTIL_RESET), or the new month has started (CAN_CONTINUE). */
const PAUSE_MODES = ["UNTIL_RESET", "CAN_CONTINUE"] as const;
type PauseMode = (typeof PAUSE_MODES)[number];
/**
 * What a debate was expected to take (0243, the contract's quota_expected and the typical share's basis): measured from five finished
 * debates of its kind (MEASURED, the default), a first estimate for a new kind (FIRST, the range), one that runs past its expected high
 * figure (OVER), or none stored (NONE: a team-funded person or a debate asked before the figure was stored).
 */
const EXPECTED_MODES = ["MEASURED", "FIRST", "OVER", "NONE"] as const;
type ExpectedMode = (typeof EXPECTED_MODES)[number];
/** Owner review 3 Nov 2026: how a NEW dig ends — it finishes (default), fails once its run time is up, or pauses at the month wall. */
const DIG_END_MODES = ["SETTLE", "FAIL", "PAUSE", "ONE_COMPANY_AT_PICKUP"] as const;
type DigEndMode = (typeof DIG_END_MODES)[number];

function choice<T extends string>(name: string, raw: string | undefined, allowed: readonly T[], fallback: T): T {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = raw.trim().toUpperCase();
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new Error(`${name}_INVALID: ${raw} (allowed: ${allowed.join(", ")})`);
}

function seconds(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name}_INVALID: ${raw}`);
  return value;
}

const PORT = (() => {
  const raw = process.env.MOCK_PORT?.trim() || "4011";
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`MOCK_PORT_INVALID: ${raw}`);
  return port;
})();
const HOST = "127.0.0.1";
const RUN_SECONDS = seconds("MOCK_RUN_SECONDS", 25);
const STORY_WRITING_SECONDS = seconds("MOCK_STORY_WRITING_SECONDS", 40);
const POSTED_STORY_SECONDS = seconds("MOCK_POSTED_STORY_SECONDS", 10);
/** dig-f1 (V4 screen review, 3 Nov 2026): how long the first debate's main answer is still being rewritten after the mock starts. */
const MAIN_ANSWER_SECONDS = seconds("MOCK_MAIN_ANSWER_SECONDS", 45);
const QUIET = process.env.MOCK_QUIET === "1";
// The step before Start and the saved questions log their requests as this file does (they never read the environment themselves).
setStartStepLogging(!QUIET);
setSavedQuestionsLogging(!QUIET);
setPublicVotesLogging(!QUIET);
let roomMode: RoomMode = choice("MOCK_ROOM", process.env.MOCK_ROOM, ROOM_MODES, "FITS");
let askMode: AskMode = choice("MOCK_ASK", process.env.MOCK_ASK, ASK_MODES, "AUTO");
/** The dig brief's scene (dig-brief.ts): AI (default), PLAIN, NONE, SLOW or TAKEN. */
let digBriefScene: DigBriefScene = choice("MOCK_BRIEF", process.env.MOCK_BRIEF, DIG_BRIEF_SCENES, "AI");
let planMode: PlanMode = choice("MOCK_PLAN", process.env.MOCK_PLAN, PLAN_MODES, "PLUS");
let usageMode: UsageMode = choice("MOCK_USAGE", process.env.MOCK_USAGE, USAGE_MODES, "NORMAL");
/** When Settings withdrew the Plus subscription (OUG 34/2014 art. 11^1); null while it is inside its 14 days. */
let withdrawnAt: number | null = null;
/** Decision 33: the mock's review of a public debate, in memory. One dig to take out and any first-snapshot text to replace. */
type MockReview = { hidden: boolean; removed: boolean; corrected: Map<string, string>; log: { revision: number; action: string; piece_kind: null; actor_staff_id: string; at: string }[] };
const mockReview = new Map<string, MockReview>();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockFlags: any[] = [];
const MOCK_REVIEWER = "d1000000-0000-4000-8000-000000000001";
const MOCK_DIG = "d2000000-0000-4000-8000-000000000001";
const MOCK_POINTERS = ["/question", "/story_short/headline", "/story_short/summary"];
const mockAt = (value: unknown, pointer: string): string => String(pointer.split("/").slice(1).reduce((at: any, step) => at?.[step], value)); // eslint-disable-line @typescript-eslint/no-explicit-any
function mockReviewStep(row: MockReview, action: string, pointer?: string, text?: string): string | null {
  if (action === "HIDE") row.hidden = true;
  else if (action === "REPUBLISH") row.hidden = false;
  else if (!row.hidden) return "PUBLIC_REVIEW_NOT_HIDDEN";
  else if (action === "REMOVE_DIG") row.removed = true;
  else if (action === "CORRECT") row.corrected.set(pointer!, text!);
  // 0157: DECIDE records the final ground of a debate kept hidden, and writes no log row (only REPUBLISH ends a hide).
  else if (action === "DECIDE") return null;
  row.log.push({ revision: row.log.length + 1, action, piece_kind: null, actor_staff_id: MOCK_REVIEWER, at: new Date().toISOString() });
  return null;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mockReviewed(debate: any): any {
  // `mixed=REVERSE`: the first page's main-answer update and its newest dig of its own were written by one company, on its page and its
  // list row alike (the row's `main_answer_one_company`, public-votes.ts).
  const reviewed = reviewedAsIs(debate);
  return { ...reviewed, ...mixedPagePart(reviewed) };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function reviewedAsIs(debate: any): any {
  const row = mockReview.get(String(debate.public_ref));
  if (row === undefined || !row.log.some((entry) => entry.action === "CORRECT" || entry.action === "REMOVE_DIG")) return debate;
  const copy = structuredClone(debate);
  for (const [pointer, text] of row.corrected) {
    const steps = pointer.split("/").slice(1);
    const parent = steps.slice(0, -1).reduce((at: any, step) => at[step], copy); // eslint-disable-line @typescript-eslint/no-explicit-any
    parent[steps.at(-1)!] = text;
  }
  if (row.removed) { delete copy.contributions; delete copy.main_answer_update; delete copy.reports; }
  return { ...publicPageAfterCorrection(copy, row.corrected.size > 0), changed_after_review: true };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mockReviewPage(ref: string, debate: any, row: MockReview) {
  const contribution = (debate.contributions ?? [])[0];
  return { publication_ref: ref, hidden: row.hidden, revision: row.log.length, question: String(debate.question), published_at: String(debate.published_at), snapshot_unreadable: false,
    snapshot: MOCK_POINTERS.map((pointer) => ({ pointer, original: mockAt(debate, pointer), corrected: row.corrected.get(pointer) ?? null })),
    digs: contribution === undefined ? [] : [{ dig_run_id: MOCK_DIG, parent_run_id: MOCK_DIG, position_ref: contribution.position_ref, contributor: contribution.contributor, contributed_at: `${String(contribution.contributed_on)}T10:00:00.000Z`, removed: row.removed }],
    updates: contribution === undefined ? [] : [{ update_id: MOCK_DIG, update_seq: 1, dig_run_id: MOCK_DIG, kind: "PATH", position_ref: contribution.position_ref, recorded_at: `${String(contribution.contributed_on)}T10:00:00.000Z`,
      state: row.removed ? "ITS_DIG_REMOVED" : "ON_THE_PAGE", before: null, pieces: [{ pointer: "/line", original: String(contribution.line), corrected: null }] }],
    reports: [], log: row.log };
}

/** Decision 13: what a public page's dig or report waits on (the click-test's switch), and how long the mock's check and report writer take. */
let publicMode: PublicMode = choice("MOCK_PUBLIC", process.env.MOCK_PUBLIC, PUBLIC_MODES, "OPEN");
/** Owner screen review (public-f26): where the asker's debates are on their way to a public page (the click-test's switch). */
let publicState: PublicState = choice("MOCK_PUBLIC_STATE", process.env.MOCK_PUBLIC_STATE, PUBLIC_STATES, "PRIVATE");
/** The cards under a public debate's main question: linked freely, more of them, not offered to be linked, or one of them being dug: `/__mock/set?publiccards=…`. */
const PUBLIC_CARDS_MODES = ["LINK", "MORE", "NO_LINK", "DIGGING"] as const;
/** With any of them set, the first public page has these objections too, so there is something to choose from. */
const MORE_OBJECTIONS = ["Drivers were not asked.", "Winter was left out.", "Night buses were not counted."] as const;
let publicCardsMode: (typeof PUBLIC_CARDS_MODES)[number] = choice("MOCK_PUBLIC_CARDS", process.env.MOCK_PUBLIC_CARDS, PUBLIC_CARDS_MODES, "LINK");
/** Which seeded page a PUBLISHED question names (public-seed.ts PUBLIC_PAGES): `/__mock/set?publicpage=…`. */
let publicPage: PublicPage = choice("MOCK_PUBLIC_PAGE", process.env.MOCK_PUBLIC_PAGE, PUBLIC_PAGES, "FIRST");
/** Migration 0206 (refusal-reasons.ts): why the check kept something private, what it kept off above a dig, a report's reservation, a report kept off. */
let refusalMode: RefusalMode = "PERSONAL_DATA";
let keptOffMode: KeptOffMode = "NONE";
let reservationMode: OnOff = "OFF";
let keptOffReportMode: OnOff = "OFF";
/**
 * Migration 0250 (dig-check-seed.ts): the one check on the seeded dig the check kept private, what its read says (`digcheck=`) and what a
 * version sent gets (`digchecksend=`); a version taken is checked for MOCK_DIG_CHECK_SECONDS. `edited=ON` marks texts of the first public
 * page's dig as its author's edits, so the page's "Edited by its author" can be seen.
 */
const digCheckMock = createDigCheckMock(seconds("MOCK_DIG_CHECK_SECONDS", 10));
let editedMode: OnOff = "OFF";
/** The marks `edited=ON` adds to the first public page's dig: three texts its author edited, one the check's proposed version gave. */
const MOCK_EDITED_MARKS = Object.freeze([
  { pointer: "summary", by: "AUTHOR" }, { pointer: "what_changed/0", by: "AUTHOR" }, { pointer: "dig_paths/0/points/0", by: "AUTHOR" },
  { pointer: "line", by: "CHECK" }
]);
/** With `edited=ON`, the first public page's contributions with its dig's marks (a new list: the seeded page itself never changes); else nothing. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mockEditedPart(debate: any): Readonly<{ contributions?: unknown[] }> {
  if (editedMode !== "ON" || debate.public_ref !== PUBLIC_REF || !Array.isArray(debate.contributions) || debate.contributions.length === 0) return {};
  return { contributions: [{ ...debate.contributions[0], edited: MOCK_EDITED_MARKS }, ...debate.contributions.slice(1)] };
}
/**
 * The wave-2 checks (W2L-9, public-d3 A / public-f11): `ON` makes a room read that names no dig parent carry a dig's share
 * (`dig_share_percent`, the quick dig's) instead of a new question's, so a public page's dig box shows its share and its
 * period line in the click-test. The real API does not yet work a dig's share out for someone else's public debate (the
 * server need: the public room read must carry `dig_share_percent`). While it is `ON` the ask page shows no start share
 * (the contract allows one estimate per read).
 */
const PUBLIC_DIG_SHARE_MODES = ["OFF", "ON"] as const;
/** A public page that went out of date (stale-page.ts): the scene, where it is met, the page as it was seeded, and whether it is hidden now. */
let digStaleScene: DigStaleScene = "OFF";
let digStaleAt: DigStaleAt = "START";
const staleSeeds = new Map<string, unknown>();
const staleHidden = new Set<string>();
let publicDigShareMode: (typeof PUBLIC_DIG_SHARE_MODES)[number] = choice("MOCK_PUBLIC_DIG_SHARE", process.env.MOCK_PUBLIC_DIG_SHARE, PUBLIC_DIG_SHARE_MODES, "OFF");
/**
 * What the one check does with a public dig started from now on: CHECKED (default) as before; NOTHING_NEW plays a dig the server found nothing
 * new in (the person typed nothing of their own and it read no web page), which goes on the page with no AI check, and whose own check read
 * says so (dig-check-seed.ts `digCheckNothingNewReadOf`). A dig with "#refuse" in the view is refused either way.
 */
const PUBLIC_DIG_CHECK_MODES = ["CHECKED", "NOTHING_NEW"] as const;
/**
 * `onecompany=ALL`: every run read, public read and private copy's debate read says `one_company: true` (only AIs from one company took
 * part), so the seeded debates, with their web sources and reports, show as one-company debates. `OFF` (default): only the runs started with
 * `one_company_notice: true` (after `ask=ONE_COMPANY`'s notice) say it.
 */
const ONE_COMPANY_MODES = ["OFF", "ALL"] as const;
let oneCompanyMode: (typeof ONE_COMPANY_MODES)[number] = choice("MOCK_ONE_COMPANY", process.env.MOCK_ONE_COMPANY, ONE_COMPANY_MODES, "OFF");
/** `samecompany=` (same-company.ts): every debate is one company's, and an AI of that company checked its points. */
let sameCompanyMode: SameCompanyMode = choice("MOCK_SAME_COMPANY", process.env.MOCK_SAME_COMPANY, SAME_COMPANY_MODES, "OFF");
/** `unchecked=` (end-game-seed.ts): no AI could check the answers that are the thing asked for. */
let uncheckedMode: UncheckedMode = choice("MOCK_UNCHECKED", process.env.MOCK_UNCHECKED, UNCHECKED_MODES, "OFF");
/** Whether every read says one company: `onecompany=ALL`, or a `samecompany=` scene. */
const everyDebateOneCompany = (): boolean => oneCompanyMode === "ALL" || sameCompanyMode !== "OFF";
/** The runs started with the person's sign that they saw the one-company notice: their reads say `one_company: true`. */
const oneCompanyRuns = new Set<string>();
/**
 * `mixed=`: debates whose digs were written by AIs of a different number of companies than the debate itself (README "One company and
 * several, mixed"). The first seeded debate's main answer is rewritten a little after the mock starts (MOCK_MAIN_ANSWER_SECONDS): that is the
 * dig's change landing while its page is open.
 *  - REVERSE: a debate of several companies whose main answer a one-company dig rewrote. Its newest main-answer version (the one that lands)
 *    says `one_company`, as the dig d100 that wrote it does in its own run read; the first public page's main-answer update and its newest
 *    contribution say it too, as does a private copy's debate read of that page.
 *  - DROPPED: a debate of one company whose dig of several companies served: its run read says `one_company` until that dig's change lands,
 *    then no longer (the notes drop); the dig's own read never says it.
 *  - OFF (default): neither.
 */
const MIXED_MODES = ["OFF", "REVERSE", "DROPPED"] as const;
let mixedMode: (typeof MIXED_MODES)[number] = choice("MOCK_MIXED", process.env.MOCK_MIXED, MIXED_MODES, "OFF");

/** Whether a run's read says only AIs from one company took part, now (`onecompany=`, the notice's sign, `mixed=`). */
function runOneCompanyNow(run: MockRun, now: number): boolean {
  if (everyDebateOneCompany() || oneCompanyRuns.has(run.runRef)) return true;
  if (mixedMode === "DROPPED" && run.runRef === RUN_SETTLED) return run.mainAnswerReadyAt === undefined || now < run.mainAnswerReadyAt;
  return mixedMode === "REVERSE" && run.runRef === DIG_RUNS.ownView;
}

/**
 * `mixed=REVERSE`: what a page reads differently, spread over it: its main-answer update and its newest dig of its own written by one company
 * (the first public page's only). Nothing on any other page or setting.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mixedPagePart(debate: any): object {
  if (mixedMode !== "REVERSE" || debate?.public_ref !== PUBLIC_REF || debate.main_answer_update === undefined) return {};
  const contributions: object[] = Array.isArray(debate.contributions) ? debate.contributions : [];
  const newest = contributions.map((one: { own_rewrite?: boolean }, at) => (one.own_rewrite === true ? at : -1)).filter((at) => at >= 0).at(-1);
  return { main_answer_update: { ...debate.main_answer_update, one_company: true },
    ...(newest === undefined ? {} : { contributions: contributions.map((one, at) => (at === newest ? { ...one, one_company: true } : one)) }) };
}
let publicDigCheckMode: (typeof PUBLIC_DIG_CHECK_MODES)[number] = choice("MOCK_PUBLIC_DIG_CHECK", process.env.MOCK_PUBLIC_DIG_CHECK, PUBLIC_DIG_CHECK_MODES, "CHECKED");
let sessionOut = false;
/**
 * The buyer rule's answer for a signed-in browser (one with the session cookie, `/api/__mock/sign-in`): ADMIT, or REFUSE,
 * so the plans list says INVITED_ONLY and the paid plans show the invited-accounts sentence in place of their buttons.
 */
const BUYER_MODES = ["ADMIT", "REFUSE"] as const;
let buyerMode: (typeof BUYER_MODES)[number] = choice("MOCK_BUYER", process.env.MOCK_BUYER, BUYER_MODES, "ADMIT");
/** "Make public" (publish-mock.ts): the answer the publish route gives, how long it holds it, and the debates published through it. */
let publishOutcome: PublishOutcome = "PUBLISH";
let publishDelaySeconds = 0;
/** The Delete of a private debate (delete-mock.ts): how it goes, and the debates deleted since that was last set. */
const deletions = deleteMock();
const publishedRuns = new Map<string, string>();
const reviewAsked = new Set<string>();
/** A removal notice the end-of-debate check left by a press (REMOVED), taken once by POST /v1/account/removal-notice/take. */
let removalNoticeWaiting = false;
const PUBLIC_CHECK_MS = 10_000;
const PUBLIC_REPORT_MS = 8_000;
/** W4-4: how long the mock's readers take over a page added to researched. */
const RESEARCHED_READ_MS = 6_000;
let pauseMode: PauseMode = choice("MOCK_PAUSE", process.env.MOCK_PAUSE, PAUSE_MODES, "UNTIL_RESET");
let expectedMode: ExpectedMode = choice("MOCK_EXPECTED", process.env.MOCK_EXPECTED, EXPECTED_MODES, "MEASURED");
let digEndMode: DigEndMode = choice("MOCK_DIG", process.env.MOCK_DIG, DIG_END_MODES, "SETTLE");
/**
 * DRAFT (dig-d1 B, owner's screen review 3 Nov; live-seed.ts): ON serves a running dig's steps and checked findings at
 * GET /v1/runs/{id}/progress; OFF answers 404 there, as today's API does (the website then shows the one calm line).
 */
let liveMode: LiveMode = choice("MOCK_LIVE", process.env.MOCK_LIVE, LIVE_MODES, "OFF");
/**
 * DRAFT play (dig-f2; climb-seed.ts): climb=PLAY plays, from that moment, the rest of the climb of the seeded level-3 dig
 * d300 up to the first debate (each level 10 s); climb=SEED (the default) keeps d300's rewrite still writing.
 */
let climbPlayedAt: number | null = choice("MOCK_CLIMB", process.env.MOCK_CLIMB, CLIMB_MODES, "SEED") === "PLAY" ? Date.now() : null;
/** Owner review 3 Nov: what a dig that fails under `dig=FAIL` stored ("stopped partway", one of the website's fixed sentences). */
const DIG_FAILED_REASON = "RUNNER_EXECUTION_FAILED:CALL_BUDGET_EXHAUSTED";
/** R22 W5-1: whether the next report written comes out finished (OK) or failed (FAIL), and how long the mock's writer takes. */
const REPORT_MODES = ["OK", "FAIL"] as const;
type ReportMode = (typeof REPORT_MODES)[number];
let reportMode: ReportMode = choice("MOCK_REPORT", process.env.MOCK_REPORT, REPORT_MODES, "OK");
const REPORT_WRITING_MS = seconds("MOCK_REPORT_SECONDS", 8) * 1000;
/**
 * V4 start step, Task 80 (owner answer Q8, read-f3; start-step.ts): the room scene. SITEUPDATED names the next settings version 30 s
 * after the first room read; PLANFAILS fails the first two room reads; PLANFAILSALL every one. A room read comes before any question
 * is typed, so these are a switch, `roomscene=`, not words in the question.
 */
setStartRoomScene(choice("MOCK_ROOM_SCENE", process.env.MOCK_ROOM_SCENE, START_ROOM_SCENES, "NONE"));
/**
 * V4 start step, Task 80b (saved-questions.ts): the questions not started yet. PICKUP seeds the #pickup scene's two; NONE keeps none.
 * The list is read on step 1, before any question is typed, so this is a switch, `saved=`, not words in the question.
 */
setSavedQuestionsScene(choice("MOCK_SAVED", process.env.MOCK_SAVED, MOCK_SAVED_SWITCH, "NONE"));

// ---------------------------------------------------------------------------------------------------------------
// The seeded world
// ---------------------------------------------------------------------------------------------------------------

const T0 = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();

const RUN_SETTLED = "11111111-1111-4111-8111-111111111111";
const RUN_RUNNING = "22222222-2222-4222-8222-222222222222";
const RUN_WAITING = "33333333-3333-4333-8333-333333333333";
const RUN_FAILED = "44444444-4444-4444-8444-444444444444";
const RUN_STORY_WRITING = "55555555-5555-4555-8555-555555555555";
const RUN_FREE = "66666666-6666-4666-8666-666666666666";
const RUN_SEARCH_FAILED = "77777777-7777-4777-8777-777777777777";
const RUN_DIG = "88888888-8888-4888-8888-888888888888";
const ANSWER_SETTLED = "aaaa1111-1111-4111-8111-111111111111";
const ANSWER_STORY_WRITING = "aaaa5555-5555-4555-8555-555555555555";
const ANSWER_FREE = "aaaa6666-6666-4666-8666-666666666666";
const ANSWER_SEARCH_FAILED = "aaaa7777-7777-4777-8777-777777777777";
const ANSWER_DIG = "aaaa8888-8888-4888-8888-888888888888";
/** A code lib/v3/runFailure.ts knows: "the AIs chosen were not available" (MODELS_UNAVAILABLE). */
const FAILED_REASON = "RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM";
/** V4 start step, Task 81 (branches.ts): the seeded answer's four positions, the roots of a path debate's b1..b4 once argued. */
const POSITION_NODE_IDS = Object.freeze(["n-mix", "n-renew", "n-nuclear", "n-smr"]);

const SESSION = Object.freeze({
  asker_id: "owner:0f6c2b1e-3a4d-4c5e-9f70-112233445566",
  session_id: "5e551011-7c3a-4f2b-9d1e-0a1b2c3d4e5f",
  caller_scope: "ASKER",
  ownership_provenance: "server_session",
  provisional_identity_model: false
});
/** ask-d6 A: the account's address, read by the V4 header for the round button's initial ("M"). */
const ACCOUNT_EMAIL = Object.freeze({ email: "maria@example.com", recovery_email: null, pending: null, pseudonym: "CobaltFalcon4821" });
const ENGLISH = Object.freeze({ tag: "en", name: "English" });
/** The premium roster, read from the contract (the same ids the fixture's makers use). */
const MODELS: readonly string[] = Object.freeze([...C.PLAN_TIER_ROSTERS.premium]);

type MockRun = {
  runRef: string;
  question: string;
  seq: number;
  /** Absent: never settles (stays RUNNING, or WAITING/FAILED below). */
  settleAt?: number;
  waiting?: boolean;
  /** It waits for its AIs, and why; `ais=BACK` starts it. */
  waitsForAis?: "BUSY" | "ONE_COMPANY";
  failedReason?: string;
  answerId?: string;
  /** The story reads WRITING until this moment, READY after it. */
  storyReadyAt?: number;
  /** The draft web case its answer carries (web-seed.ts). */
  web?: WebCase;
  /** The question's language, when it is not English (the Arabic scene). */
  language?: Readonly<{ tag: string; name: string }>;
  /** W2-7 (money rule): its planned calls and searches paused at the month wall, until Continue (POST /v1/runs/{id}/continue). */
  monthPaused?: boolean;
  /**
   * Draft (journey-d2, and the shelf's cards, owner's screen review 3 Nov): when it started; absent while it waits to
   * start. One time for both draft reads: the run read's `started_at` (DraftRunStartedAtSchema) and the answer list's
   * `started_at` on open runs (DraftShelfRowPartSchema).
   */
  startedAt?: number;
  /** Owner review 3 Nov: a run with `failedReason` fails only from this moment (a new dig under `dig=FAIL`); absent: failed from the start. */
  failsAt?: number;
  /** Owner review 3 Nov: what a FAILED run took from the person's quota (the contract's `quota_used` since Task 57c, so both views send it). */
  quotaUsed?: "NONE" | "SOME";
  /** V4 start step, Task 57g: a FAILED run that Continue would continue where it stopped (the contract's `continuable`, Task 57e's `reusable`). */
  continuable?: true;
  /** V4 start step, Task 57m: a FAILED run whose two continues failed again (the contract's `keeps_failing`): never continued. */
  keepsFailing?: true;
  /** Task 57g: a failed run Continue continued; while it runs again a second press is CONTINUING too, as on the API. */
  continued?: boolean;
  /** Owner review 3 Nov: a dig paused under `dig=PAUSE` finishes its run time once Continue is pressed. */
  settlesAfterContinue?: boolean;
  /** dig-f1: its main answer is still being rewritten until this moment, then has its newest version (rewrite-seed.ts mainAnswerAt). */
  mainAnswerReadyAt?: number;
  /** Task 79c (owner answer Q33 A): a dig made on someone else's public page, with its first pick's words (null: it had none). */
  publicDig?: Readonly<{ pick: string | null; publicRef?: string; place?: string | null }>;
  /** A public dig started with `publicdigcheck=NOTHING_NEW`: when it went on the page with no check (null until then). */
  publicNothingNew?: Readonly<{ decidedAt: string | null }>;
  /** V4 start step, Task 81 (branches.ts): a new question argued as a path debate (the paths sent at Start, or none: the AIs choose). */
  paths?: MockPathRun;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  answer?: any;
};

const runs = new Map<string, MockRun>();
const runsByAnswer = new Map<string, MockRun>();
let nextSeq = 100;
/**
 * V4 start step, Task 75d (owner, 5 Nov): the reading level each run was asked at, kept when POST /v1/asks accepts it, as the API
 * keeps it (a new question its own, a dig its debate's, a dig on a public page the page's). The seeded runs have none.
 */
const askedLevels = new Map<string, string>();

function addRun(run: MockRun): MockRun {
  runs.set(run.runRef, run);
  if (run.answerId !== undefined) runsByAnswer.set(run.answerId, run);
  return run;
}

/** `mixed=REVERSE`: the first debate's newest main-answer version (the second, d100's) was written by one company. */
function mixedMainAnswer(run: MockRun, main: AnswerMainAnswer): AnswerMainAnswer {
  if (mixedMode !== "REVERSE" || run.runRef !== RUN_SETTLED || main.current === null || main.current.version < 2) return main;
  const marked = (version: MainAnswerVersion): MainAnswerVersion => (version.version >= 2 ? { ...version, one_company: true } : version);
  return { ...main, current: marked(main.current), history: main.history.map(marked) };
}

/** A run's answer as it stands now: dig-f1, the first debate's main answer is rewritten a little after the mock starts. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function answerNow(run: MockRun, now = Date.now(), playedAt: number | null = climbPlayedAt): any {
  const told = run.answer?.contribution === undefined ? run.answer : { ...run.answer, contribution: withMockRefusals(run.answer.contribution, refusalMode, keptOffMode) };
  const main = run.mainAnswerReadyAt === undefined ? told : { ...told, main_answer: mixedMainAnswer(run, mainAnswerAt(now, run.mainAnswerReadyAt)) };
  // V4 start step, Task 81 (branches.ts): a carry-on debate's answer names the part it is running now (the digs, then the report).
  const answer = run.paths === undefined ? main : { ...main, ...mockAnswerCarryOn({ run: run.paths, sinceAnswerMs: now - (run.settleAt ?? now) }) };
  return playedAt === null ? answer : withClimb(answer, run.runRef, climbAt(now, playedAt));
}

/** dig-f2 (climb=PLAY): the seeded trail's answers as the played climb has left them (climb-seed.ts). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function withClimb(answer: any, runRef: string, parts: ClimbParts): any {
  if (runRef === DIG_RUNS.root) return { ...answer, path_rewrites: parts.rootPaths };
  if (runRef === DIG_RUNS.levelOne) return { ...answer, path_rewrites: parts.levelOnePaths };
  if (runRef === DIG_RUNS.levelTwo) return { ...answer, path_rewrites: parts.levelTwoPaths };
  if (runRef === DIG_RUNS.levelThree) return { ...answer, dig: { ...answer.dig, rewrite: parts.levelThreeRewrite } };
  return answer;
}

function settledRun(input: Readonly<{
  runRef: string; answerId: string; question: string; seq: number; askedAt: number; settleAt: number; storyReadyAt: number;
  web: WebCase;
  /** W3-4: a dig's own part (its parent, places, level, picks); else the seeded one, if any. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dig?: any;
  /** V4 start step, Task 81 (branches.ts): a new question argued as a path debate. */
  paths?: MockPathRun;
}>): MockRun {
  const dig = input.dig ?? DIG_ANSWERS[input.runRef];
  const base = seed.answer({
    answerId: input.answerId,
    runRef: input.runRef,
    question: input.question,
    askedAt: iso(input.askedAt),
    servedAt: iso(input.settleAt),
    web: input.web
  });
  return addRun({
    runRef: input.runRef,
    question: input.question,
    seq: input.seq,
    settleAt: input.settleAt,
    startedAt: input.askedAt,
    answerId: input.answerId,
    storyReadyAt: input.storyReadyAt,
    web: input.web,
    ...(input.paths === undefined ? {} : { paths: input.paths }),
    answer: {
      ...base,
      // W2-7: the seeded digs' rewrites of their parents' paths, and a dig's own part (rewrite-seed.ts).
      ...(PATH_REWRITES[input.runRef] === undefined ? {} : { path_rewrites: PATH_REWRITES[input.runRef] }),
      // What would change the answer now: once a dig gave back a result, the narrower points still open and the cards nobody dug.
      ...(input.runRef === DIG_RUNS.root ? { open_now: rootOpenNow(base.residual_objections, STORY_CHANGE_TEXT) } : {}),
      ...(dig === undefined ? {} : { dig }),
      // V4 start step, Task 81 (branches.ts): a path debate's answer: every path done ("+ N more" from the menu), and its web part named
      // by path id, as on the API (the path id is the position everywhere).
      ...(input.paths === undefined ? {} : mockAnswerPathsPart({ run: input.paths, positionNodeIds: POSITION_NODE_IDS, web: base.web }))
    }
  });
}

settledRun({
  runRef: RUN_SETTLED, answerId: ANSWER_SETTLED, seq: 2,
  question: "Should countries build new nuclear power, or put the money into renewables and storage?",
  askedAt: Date.parse("2026-10-27T15:12:00.000Z"), settleAt: Date.parse("2026-10-27T15:40:00.000Z"), storyReadyAt: 0, web: "PAID"
}).mainAnswerReadyAt = T0 + MAIN_ANSWER_SECONDS * 1000;
addRun({ runRef: RUN_RUNNING, seq: 5, startedAt: T0 - 4 * 60_000, question: "Is a four-day work week good for productivity and for workers?" });
addRun({ runRef: RUN_WAITING, seq: 3, waiting: true, question: "Should my town close the old centre to cars at weekends?" });
/**
 * The first failed question, as seeded. V4 start step, independent review of Task 57g: its stop is ours (the API's rule,
 * apps/api/src/run-continue.ts stopIsOurs), so its read says `continuable` and its Continue continues it, as the API's do; it is the
 * click-test's "continuable, nothing used" page. The switch `failed=RESET` seeds it again.
 */
function seedFailed(): void {
  const before = runs.get(RUN_FAILED);
  if (before?.answerId !== undefined) runsByAnswer.delete(before.answerId);
  addRun({
    runRef: RUN_FAILED, seq: 1, failedReason: FAILED_REASON,
    // Owner review 3 Nov (draft): the models were gone when it was claimed, so it never began and nothing was taken.
    quotaUsed: "NONE",
    question: "Will AI tutors replace homework help from teachers within five years?",
    continuable: true
  });
}
seedFailed();
settledRun({
  runRef: RUN_STORY_WRITING, answerId: ANSWER_STORY_WRITING, seq: 4,
  question: "Should Romania build two new reactors at Cernavodă, or spend the money on wind, solar and batteries?",
  askedAt: T0 - 30 * 60_000, settleAt: T0 - 60_000, storyReadyAt: T0 + STORY_WRITING_SECONDS * 1000, web: "PAID"
});
// Perplexity plan W1-7: a debate asked on the Free plan (never searched), a paid debate whose search failed, and a dig of
// the first debate (its link is in the account memory below, and it reopened that debate's investigation).
settledRun({
  runRef: RUN_FREE, answerId: ANSWER_FREE, seq: 6, web: "FREE",
  question: "Should Europe bet on new nuclear power or on renewables? (asked on the Free plan)",
  askedAt: Date.parse("2026-10-26T09:00:00.000Z"), settleAt: Date.parse("2026-10-26T09:20:00.000Z"), storyReadyAt: 0
});
// The debate the first public page was published from (public-seed.ts PUBLIC_REF): the mock's person's own, with the page's question and its
// main answer as the page shows it, so the owner's own address and the public address show the same debate. With
// `/__mock/set?publicstate=PUBLISHED` the owner's read names it for that page (and its visibility says it is published there).
const RUN_PUBLIC_OWN = "f3100000-0000-4000-8000-000000000001";
settledRun({
  runRef: RUN_PUBLIC_OWN, answerId: "aaaaf310-0000-4000-8000-000000000001", seq: 41, web: "PAID",
  question: "Should cities make public transport free?",
  askedAt: Date.parse("2026-10-20T07:40:00.000Z"), settleAt: Date.parse("2026-10-20T08:00:00.000Z"), storyReadyAt: 0
}).answer.main_answer = {
  current: { version: 1, updated_at: "2026-10-28T16:00:00.000Z", trigger: "PATH_REWRITE", position_ref: "n-mix",
    segments: [{ text: "Better service first, and free fares for those who need them, also in small towns, though the studies there are few." }] },
  history: [{ version: 1, updated_at: "2026-10-28T16:00:00.000Z", trigger: "PATH_REWRITE", position_ref: "n-mix",
    segments: [{ text: "Better service first, and free fares for those who need them, also in small towns, though the studies there are few." }] }]
};
const searchFailedRun = settledRun({
  runRef: RUN_SEARCH_FAILED, answerId: ANSWER_SEARCH_FAILED, seq: 7, web: "FAILED",
  question: "Should my country keep its old nuclear reactors running for another twenty years?",
  askedAt: Date.parse("2026-10-28T11:00:00.000Z"), settleAt: Date.parse("2026-10-28T11:25:00.000Z"), storyReadyAt: 0
});
// A dig of its second objection gave back its result (card-dig-seed.ts): the card is gone, the main answer took it in, and what is open
// now names the narrower point the dig left.
Object.assign(searchFailedRun.answer as object, cardDigParentPart(searchFailedRun.answer?.residual_objections ?? [], STORY_CHANGE_TEXT));
settledRun({
  runRef: CARD_DIG.runRef, answerId: CARD_DIG.answerId, seq: CARD_DIG.seq, web: "FAILED", question: CARD_DIG.question,
  askedAt: Date.parse(CARD_DIG.askedAt), settleAt: Date.parse(CARD_DIG.settledAt), storyReadyAt: 0, dig: CARD_DIG_ANSWER
});
settledRun({
  runRef: RUN_DIG, answerId: ANSWER_DIG, seq: 8, web: "PAID",
  question: "Does this hold up, and when? Batteries and long-distance power lines can already cover multi-day lulls in wind and sun at an acceptable cost.",
  askedAt: Date.parse("2026-10-29T08:00:00.000Z"), settleAt: Date.parse("2026-10-29T08:12:00.000Z"), storyReadyAt: 0
});
// W2-7 (dig model): a dig with the person's own view (level 1), a dig of the dig (level 2) and a dig of that (level 3),
// whose rewrite is still writing; and a debate paused at the month wall (money rule).
for (const dig of SEEDED_NEW_DIGS) {
  settledRun({
    runRef: dig.runRef, answerId: dig.answerId, seq: dig.seq, web: "PAID", question: dig.question,
    askedAt: Date.parse(dig.askedAt), settleAt: Date.parse(dig.settledAt), storyReadyAt: 0
  });
}
addRun({ runRef: RUN_PAUSED, seq: 12, monthPaused: true, startedAt: T0 - 40 * 60_000, question: "Should my region build a hydrogen pipeline or more power lines?" });
// W3-4: a dig at the deepest level (10), whose map offers no dig anywhere (rewrite-seed.ts DEEPEST_DIG).
settledRun({
  runRef: DEEPEST_DIG.runRef, answerId: DEEPEST_DIG.answerId, seq: DEEPEST_DIG.seq, web: "PAID", question: DEEPEST_DIG.question,
  askedAt: Date.parse(DEEPEST_DIG.askedAt), settleAt: Date.parse(DEEPEST_DIG.settledAt), storyReadyAt: 0, dig: DEEPEST_DIG.dig
});
// The click-test's Arabic debate: its question and its report are in Arabic, so the page offers Print in place of the PDF.
settledRun({
  runRef: ARABIC_RUN.runRef, answerId: ARABIC_RUN.answerId, seq: 40, web: "PAID", question: ARABIC_RUN.question,
  askedAt: Date.parse("2026-10-30T09:00:00.000Z"), settleAt: Date.parse("2026-10-30T09:20:00.000Z"), storyReadyAt: 0
}).language = Object.freeze({ tag: "ar", name: "Arabic" });
// The end game (end-game-seed.ts): the debates whose answer is the thing the person asked for, and one whose answer could not be written.
for (const scene of END_GAME_SCENES) {
  const run = settledRun({
    runRef: scene.runRef, answerId: scene.answerId, seq: scene.seq, web: scene.web, question: scene.question,
    askedAt: Date.parse(scene.askedAt), settleAt: Date.parse(scene.settledAt), storyReadyAt: 0
  });
  Object.assign(run.answer, endGameAnswerPart(scene, run.answer.web));
  if (scene.language !== null) run.language = Object.freeze({ ...scene.language });
  if (scene.dug !== null) {
    settledRun({
      runRef: scene.dug.digRunId, answerId: scene.dug.digAnswerId, seq: scene.dug.seq, web: scene.web, question: scene.dug.question,
      askedAt: Date.parse(scene.dug.askedAt), settleAt: Date.parse(scene.dug.settledAt), storyReadyAt: 0,
      dig: { parent_run_id: scene.runRef, position_ref: scene.dug.path_id, places: [`path:${scene.dug.path_id}`], level: 1, picks: [],
        rewrite: run.answer.path_rewrites.paths[0].history[0] }
    });
  }
}
addRun({ runRef: END_GAME_FAILED.runRef, seq: END_GAME_FAILED.seq, question: END_GAME_FAILED.question, failedReason: END_GAME_FAILED.reason,
  quotaUsed: END_GAME_FAILED.quotaUsed, continuable: true });
// The owner's answers of 5 Nov (questions 3 A and 20 A; failed-seed.ts): a debate with seven digs that did not finish, one
// per reason group, and a failed question whose draft view says it used some of the quota.
settledRun({
  runRef: FAILED_DIGS_PARENT.runRef, answerId: FAILED_DIGS_PARENT.answerId, seq: FAILED_DIGS_PARENT.seq, web: "PAID", question: FAILED_DIGS_PARENT.question,
  askedAt: Date.parse(FAILED_DIGS_PARENT.askedAt), settleAt: Date.parse(FAILED_DIGS_PARENT.settledAt), storyReadyAt: 0
});
/**
 * The seven failed digs, as seeded. V4 start step, Task 57i: the two whose stop is ours read `continuable` (failed-seed.ts), so their
 * "Try this dig again" continues the same dig (continueStoppedRun: it runs again, then finishes); `failed=RESET` seeds them again.
 */
function seedFailedDigs(): void {
  for (const dig of FAILED_DIGS) {
    const before = runs.get(dig.runRef);
    if (before?.answerId !== undefined) runsByAnswer.delete(before.answerId);
    addRun({ runRef: dig.runRef, seq: dig.seq, question: dig.question, failedReason: dig.reason, quotaUsed: dig.quotaUsed,
      ...(dig.continuable === true ? { continuable: true as const } : {}),
      // Task 57m: the dig whose two continues failed again (failed-seed.ts: dig 1).
      ...(dig.keepsFailing === true ? { keepsFailing: true as const } : {}) });
  }
}
seedFailedDigs();
/**
 * The failed question that used some of the quota and can continue (failed-seed.ts RUN_FAILED_SOME), as seeded. V4 start step, Task 57g:
 * its Continue replaces it with a run that runs again and finishes (continueStoppedRun); the switch `failed=RESET` seeds it again.
 */
function seedFailedSome(): void {
  const before = runs.get(RUN_FAILED_SOME.runRef);
  if (before?.answerId !== undefined) runsByAnswer.delete(before.answerId);
  addRun({ runRef: RUN_FAILED_SOME.runRef, seq: RUN_FAILED_SOME.seq, question: RUN_FAILED_SOME.question, failedReason: RUN_FAILED_SOME.reason,
    quotaUsed: RUN_FAILED_SOME.quotaUsed, continuable: RUN_FAILED_SOME.continuable });
}
seedFailedSome();
/**
 * V4 start step, Task 57j: the failed question an update set aside that can continue (failed-seed.ts RUN_FAILED_SET_ASIDE), as seeded; its
 * Continue runs it again and it finishes (continueStoppedRun); the switch `failed=RESET` seeds it again.
 */
function seedFailedSetAside(): void {
  const before = runs.get(RUN_FAILED_SET_ASIDE.runRef);
  if (before?.answerId !== undefined) runsByAnswer.delete(before.answerId);
  addRun({ runRef: RUN_FAILED_SET_ASIDE.runRef, seq: RUN_FAILED_SET_ASIDE.seq, question: RUN_FAILED_SET_ASIDE.question,
    failedReason: RUN_FAILED_SET_ASIDE.reason, quotaUsed: RUN_FAILED_SET_ASIDE.quotaUsed, continuable: RUN_FAILED_SET_ASIDE.continuable });
}
seedFailedSetAside();
/**
 * V4 start step, Task 57m: the failed question whose two continues failed again (failed-seed.ts RUN_FAILED_KEEPS_FAILING): its read says
 * `keeps_failing`, its Continue is refused; the switch `failed=RESET` seeds it again.
 */
function seedFailedKeepsFailing(): void {
  const before = runs.get(RUN_FAILED_KEEPS_FAILING.runRef);
  if (before?.answerId !== undefined) runsByAnswer.delete(before.answerId);
  addRun({ runRef: RUN_FAILED_KEEPS_FAILING.runRef, seq: RUN_FAILED_KEEPS_FAILING.seq, question: RUN_FAILED_KEEPS_FAILING.question,
    failedReason: RUN_FAILED_KEEPS_FAILING.reason, quotaUsed: RUN_FAILED_KEEPS_FAILING.quotaUsed, keepsFailing: RUN_FAILED_KEEPS_FAILING.keepsFailing });
}
seedFailedKeepsFailing();

/**
 * V4 start step, Task 57g (the owner's 7 Nov answers): Continue on a failed question that can continue. It runs again for the stand-in's run
 * time (the API runs only what never ran) and finishes with today's answer, its report's investigation opened as a new question's is; while
 * it runs, a second press is CONTINUING too (failed-seed.ts mockContinueStep).
 */
function continueStoppedRun(run: MockRun, now = Date.now()): void {
  const settleAt = now + RUN_SECONDS * 1000;
  settledRun({
    runRef: run.runRef, answerId: randomUUID(), question: run.question, seq: run.seq, askedAt: now, settleAt,
    storyReadyAt: settleAt + POSTED_STORY_SECONDS * 1000, web: "PAID"
  }).continued = true;
  // Task 57i: a dig continued in place belongs to its debate's investigation; only a question opens its own.
  const dig = digLinks.some((record) => record.child_run_id === run.runRef);
  if (!dig && investigationOf(run.runRef) === undefined) openInvestigation(run.runRef);
}

// Decision 13: the public debates, and a digger's three digs on one, each in one state of its check (seeded under the first public debate's path).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const publicDebates = new Map<string, any>([...seedPublicDebates(), ...seedLanguagePages()].map((debate) => [debate.public_ref as string, structuredClone(debate)]));
/**
 * The person's private copy of the first public page (private-copy-seed.ts): the scene (`privatecopy=`, OFF by default: the routes are not
 * there, as on a site without private copies) and what a kept-private Start gets (`privatecopystart=`).
 */
const privateCopyMock = createPrivateCopyMock({ runSeconds: RUN_SECONDS, publicPage: () => publicDebates.get(PUBLIC_REF) });
/** Task 75d: the level a public page was asked at, as its public read says (none: a page published without one). */
const publicLevelOf = (publicRef: string): string | undefined => publicDebates.get(publicRef)?.reading_level;
/** Upvotes (public-votes.ts): public right now, as the list and the vote routes mean it: a seeded page that is not hidden under review. */
const isPublicNow = (publicRef: string): boolean => publicDebates.has(publicRef) && mockReview.get(publicRef)?.hidden !== true;
const SEEDED_CONTRIBUTION_DIGS = [
  { state: "CHECKING", runRef: "c1000000-0000-4000-8000-000000000001", answerId: "aaaac100-0000-4000-8000-000000000001" },
  { state: "ON_THE_PAGE", runRef: "c1000000-0000-4000-8000-000000000002", answerId: "aaaac100-0000-4000-8000-000000000002" },
  { state: "KEPT_PRIVATE", runRef: "c1000000-0000-4000-8000-000000000003", answerId: "aaaac100-0000-4000-8000-000000000003" },
  { state: "REMOVED_AFTER_REVIEW", runRef: "c1000000-0000-4000-8000-000000000004", answerId: "aaaac100-0000-4000-8000-000000000004" }
] as const;
/** Task 79c: the seeded digs' one pick; "Your maps" shows each as its own card, "Dig: Small towns behave differently." */
const SEEDED_CONTRIBUTION_PICK = "Small towns behave differently.";
for (const [at, seeded] of SEEDED_CONTRIBUTION_DIGS.entries()) {
  const run = settledRun({
    runRef: seeded.runRef, answerId: seeded.answerId, seq: 30 + at, web: "PAID",
    // The dig's own text names the public debate's question on its context line, as every dig the site sends does.
    question: `Look deeper into this part of the answer: free fares for everyone. (a dig on a public debate, ${seeded.state})\n\n`
      + "This follows from an earlier question: “Should cities make public transport free?”",
    askedAt: Date.parse("2026-10-29T08:00:00.000Z"), settleAt: Date.parse("2026-10-29T08:12:00.000Z"), storyReadyAt: 0,
    dig: { parent_run_id: RUN_SETTLED, position_ref: "p-fares", places: ["path:p-fares"], level: 1,
      picks: [{ kind: "OWN_VIEW", place: "path:p-fares", text: SEEDED_CONTRIBUTION_PICK, by: "PERSON_OWN_VIEW" }], rewrite: null }
  });
  // Task 79c (owner answer Q33 A): the public debate is someone else's, so each is a dig made on someone else's public page.
  run.publicDig = Object.freeze({ pick: SEEDED_CONTRIBUTION_PICK, publicRef: PUBLIC_REF, place: "p-fares" });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (run.answer as any).contribution = { public_ref: PUBLIC_REF, state: seeded.state, rewrite: seeded.state === "CHECKING" || seeded.state === "REMOVED_AFTER_REVIEW" ? null
    : { line: "Free fares for everyone: partly held, by this dig's own reading.", summary: "The dig looked at small towns, and the picture stayed the same.", fate: "PARTLY_HELD", what_changed: ["Small towns are now covered."] } };
}

type RunState = "QUEUED" | "WAITING" | "CLAIMED" | "RUNNING" | "HOLDING" | "SETTLED" | "FAILED";

/** The reason of a debate or a dig its person took back while it waited. */
const TAKEN_BACK = "RUN_SETUP_FAILED:CANCELLED_BY_PERSON";

function stateOf(run: MockRun, now = Date.now()): RunState {
  if (run.failedReason !== undefined && (run.failsAt === undefined || now >= run.failsAt)) return "FAILED";
  if (run.waiting === true) return "WAITING";
  if (run.settleAt === undefined || now < run.settleAt) return "RUNNING";
  return "SETTLED";
}

/** The most debates and digs of one person that wait for AIs, as on the API. */
const WAITING_FOR_AIS_MAX = 5;

/** `ais=BACK`: the AIs can be reached again, so everything that waits for them starts now. */
function aisBack(now = Date.now()): void {
  for (const run of runs.values()) {
    if (run.waitsForAis === undefined) continue;
    const later = now - (run.startedAt ?? now);
    delete run.waitsForAis;
    run.waiting = false;
    run.startedAt = now;
    if (run.settleAt !== undefined) run.settleAt += later;
    if (run.storyReadyAt !== undefined) run.storyReadyAt += later;
  }
}

/** A waiting question's expected start: 20 minutes after the mock started, rolled forward once that has passed. */
function waitsUntil(now = Date.now()): string {
  const planned = T0 + 20 * 60_000;
  return iso(planned > now ? planned : now + 20 * 60_000);
}

function nextUtcMidnight(now = Date.now()): string {
  const date = new Date(now);
  return iso(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1));
}

function storyStatusOf(run: MockRun, now = Date.now()): StoryStatus {
  return run.storyReadyAt !== undefined && now >= run.storyReadyAt ? "READY" : "WRITING";
}

// ---------------------------------------------------------------------------------------------------------------
// The account memory of migration 0131 (reading level, last visits, dig links), kept in memory
// ---------------------------------------------------------------------------------------------------------------

type DigLink = { parent_run_id: string; child_run_id: string; places: string[]; mode: "quick" | "thorough"; created_at: string };

let readingLevel: string | null = null;
/** Settings' "Help us improve" (0235): when it was turned off, or null while on (it starts on); shown, as for a paid-plan person. */
let improveOffSince: string | null = null;
const improveSetting = () => ({ offered: true as const, shown: true, state: improveOffSince === null ? "on" as const : "off" as const,
  off_since: improveOffSince });
const lastVisits = new Map<string, { seen_at: string; items: Record<string, string> }>();
const digLinks: DigLink[] = [];

// ---------------------------------------------------------------------------------------------------------------
// Investigations (DRAFT, web-draft.ts): a debate and all its digs. Open until the person asks for the report; a dig on a
// closed one reopens it. While any is open, the person's ONE reserve is kept (the room read's "reserve kept").
// ---------------------------------------------------------------------------------------------------------------

type Investigation = {
  investigation_id: string;
  root_run_id: string;
  state: "OPEN" | "CLOSED";
  digs: DigLink[];
  closings: Array<{ report_version: number; closed_at: string; report: "WRITING" | "READY" | "FAILED"; answer_id: string | null }>;
};
const investigations = new Map<string, Investigation>();
/** Run id → the root run of its investigation. */
const investigationOfRun = new Map<string, string>();

function openInvestigation(rootRunId: string, closings: Investigation["closings"] = [], state: Investigation["state"] = "OPEN"): Investigation {
  const investigation: Investigation = { investigation_id: randomUUID(), root_run_id: rootRunId, state, digs: [], closings };
  investigations.set(rootRunId, investigation);
  investigationOfRun.set(rootRunId, rootRunId);
  return investigation;
}

function investigationOf(runId: string): Investigation | undefined {
  const root = investigationOfRun.get(runId);
  return root === undefined ? undefined : investigations.get(root);
}

/** GET /v1/runs/{id}/dig-links: the link this debate was dug by (or null), and the digs made from it, oldest first. */
function digLinksOf(runId: string) {
  const copy = (record: DigLink) => ({ ...record, places: [...record.places] });
  const parent = digLinks.find((record) => record.child_run_id === runId);
  return { parent: parent === undefined ? null : copy(parent), children: digLinks.filter((record) => record.parent_run_id === runId).map(copy) };
}

const anyInvestigationOpen = () => [...investigations.values()].some((investigation) => investigation.state === "OPEN");

/**
 * Records a dig's link (0131's identity.record_dig_link) and puts the dig in its parent's investigation, reopening it
 * if it was closed. The same link again is a no-op; a child already dug from another parent is a CONFLICT.
 */
function linkDig(parentRunId: string, link: Readonly<{ child_run_id: string; places: readonly string[]; mode: "quick" | "thorough" }>, now = Date.now()): "RECORDED" | "NOT_OWNED" | "CONFLICT" {
  if (!runs.has(parentRunId) || !runs.has(link.child_run_id)) return "NOT_OWNED";
  const earlier = digLinks.find((record) => record.child_run_id === link.child_run_id);
  if (earlier !== undefined) return earlier.parent_run_id === parentRunId ? "RECORDED" : "CONFLICT";
  const record: DigLink = { parent_run_id: parentRunId, child_run_id: link.child_run_id, places: [...link.places], mode: link.mode, created_at: iso(now) };
  digLinks.push(record);
  const investigation = investigationOf(parentRunId) ?? openInvestigation(parentRunId);
  const placeholder = investigations.get(link.child_run_id);
  // A dig asked as a new question first had an investigation of its own; it joins its parent's.
  if (placeholder !== undefined && placeholder.digs.length === 0 && placeholder.closings.length === 0) investigations.delete(link.child_run_id);
  investigation.digs.push(record);
  investigation.state = "OPEN";
  investigationOfRun.set(link.child_run_id, investigation.root_run_id);
  return "RECORDED";
}

// Seeded: run 1111 was closed once (report version 1) and reopened by its dig 8888; 5555 and 7777 are open; the Free
// debate 6666 was closed. Run 4444 (failed) has none; 2222 and 3333 (running, waiting) are open.
openInvestigation(RUN_SETTLED, [{ report_version: 1, closed_at: "2026-10-28T09:00:00.000Z", report: "READY", answer_id: ANSWER_SETTLED }], "CLOSED");
linkDig(RUN_SETTLED, { child_run_id: RUN_DIG, places: ["p:n-renew-storage"], mode: "quick" }, Date.parse("2026-10-29T08:00:00.000Z"));
openInvestigation(RUN_STORY_WRITING);
openInvestigation(RUN_FREE, [{ report_version: 1, closed_at: "2026-10-26T10:00:00.000Z", report: "READY", answer_id: ANSWER_FREE }], "CLOSED");
openInvestigation(RUN_SEARCH_FAILED);
linkDig(RUN_SEARCH_FAILED, { child_run_id: CARD_DIG.runRef, places: [CARD_DIG.place], mode: CARD_DIG.mode }, Date.parse(CARD_DIG.askedAt));
openInvestigation(RUN_RUNNING);
openInvestigation(RUN_WAITING);
openInvestigation(RUN_PAUSED);
openInvestigation(ARABIC_RUN.runRef, [{ report_version: 1, closed_at: "2026-10-30T10:00:00.000Z", report: "READY", answer_id: ARABIC_RUN.answerId }], "CLOSED");
// The end game's recipe and Hebrew loaf have their report, whose version carries the thing (investigationReports), so the report page and
// its PDF open with it; the other two investigations stay open.
for (const scene of END_GAME_SCENES) {
  const opened = endGameSceneInvestigation(scene);
  openInvestigation(scene.runRef, opened.closings.map((closing) => ({ ...closing })), opened.state);
  if (scene.dug !== null) {
    linkDig(scene.runRef, { child_run_id: scene.dug.digRunId, places: [`path:${scene.dug.path_id}`], mode: "quick" }, Date.parse(scene.dug.askedAt));
  }
}
// W2-7: the dig trail. Each dig joins the first debate's investigation (a dig of a dig too).
for (const dig of SEEDED_NEW_DIGS) {
  const answer = DIG_ANSWERS[dig.runRef]!;
  linkDig(answer.parent_run_id, { child_run_id: dig.runRef, places: answer.places, mode: dig.mode }, Date.parse(dig.askedAt));
}
linkDig(DEEPEST_DIG.dig.parent_run_id, { child_run_id: DEEPEST_DIG.runRef, places: DEEPEST_DIG.dig.places, mode: DEEPEST_DIG.mode },
  Date.parse(DEEPEST_DIG.askedAt));
// Questions 3 A and 20 A (5 Nov): the seven failed digs hang on their own debate's map, which opens its own investigation.
for (const dig of FAILED_DIGS) linkDig(FAILED_DIGS_PARENT.runRef, { child_run_id: dig.runRef, places: [dig.place], mode: dig.mode }, Date.parse(dig.askedAt));

/** W3-4: a debate's dig level, as its answer says it (0: a first debate, or a run with no answer yet). */
function digLevelOfRun(runRef: string): number {
  const level = runs.get(runRef)?.answer?.dig?.level;
  return typeof level === "number" ? level : 0;
}

/**
 * W3-4: a new dig's own part (AnswerDigSchema), from the ask's parent: the path its places name first (or none), its
 * level, and each pick with who wrote it — the person's own view, or a suggestion as written or edited (compared with the
 * text the parent's answer suggested).
 */
/** The mock person's own debate is public: the first public page, published from RUN_PUBLIC_OWN, while it is shown. */
function ownRunIsPublic(runId: string): boolean {
  return runId === RUN_PUBLIC_OWN && publicState === "PUBLISHED" && publicPage === "FIRST" && isPublicNow(PUBLIC_REF);
}

function digPartOf(parent: DraftAskParent, level: number) {
  const parentAnswer = runs.get(parent.parent_run_id)?.answer;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const suggested = new Map<string, string>((parentAnswer?.web?.paths ?? []).flatMap((path: any) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    path.suggestions.map((item: any) => [item.suggestion_id, item.text] as [string, string])));
  const pathPlace = parent.places.find((place) => place.startsWith("path:"));
  // A narrower point a dig left open ("open:<path ref>") is dug as a dig on its path, as the API admits it.
  const openUnder = parent.places.map((place) => C.openPointPathOf(place)).find((under) => under !== null) ?? null;
  // An open point of the answer ("eg:<version>:<index>") is dug on the path it belongs to, or under the question itself.
  const openPoint = openPointOfAnswer(parentAnswer, parent.places[0] ?? "");
  return {
    parent_run_id: parent.parent_run_id,
    position_ref: openPoint?.path_id ?? openUnder ?? (pathPlace === undefined ? null : pathPlace.slice("path:".length).replace(/#\d+$/u, "")),
    places: [...parent.places],
    level,
    picks: (parent.picks ?? []).map((pick) => ({
      kind: pick.kind,
      place: pick.place,
      text: pick.text,
      by: pick.kind === "OWN_VIEW" ? "PERSON_OWN_VIEW"
        : suggested.get(pick.suggestion_id ?? "") === pick.text ? "AI_SUGGESTION" : "PERSON_EDITED"
    })),
    rewrite: null
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Response bodies
// ---------------------------------------------------------------------------------------------------------------

/** How long before its answer a thing the person asked for is being checked; until then, from its last path on, it is being written. */
const END_GAME_CHECK_MS = 3_000;

/** Where the writing of the thing the person asked for stands: only while the run works and every path is done, as on the API. */
function answerStepOf(run: MockRun, state: RunState, now: number): Readonly<{ answer_step?: "WRITING" | "CHECKING" }> {
  if (state !== "RUNNING" || run.paths === undefined || run.answer?.end_game === undefined || run.settleAt === undefined) return {};
  const { branches } = mockRunPathsPart({ run: run.paths, positionNodeIds: POSITION_NODE_IDS, state, elapsedMs: now - (run.startedAt ?? now), sinceAnswerMs: 0 });
  if (branches === undefined || branches.paths.some((path) => path.state === "LOOKING")) return {};
  return { answer_step: run.settleAt - now > END_GAME_CHECK_MS ? "WRITING" : "CHECKING" };
}

function runProjection(run: MockRun, now = Date.now()) {
  const state = stateOf(run, now);
  const level = askedLevels.get(run.runRef);
  return {
    run_ref: run.runRef,
    question_line: run.question,
    state,
    terminal_reason: state === "FAILED" ? run.failedReason ?? null : null,
    hold_until: null,
    argument_language: run.language ?? ENGLISH,
    waits_until: state === "WAITING" ? waitsUntil(now) : null,
    waits_for: null,
    ...(state === "WAITING" && run.waitsForAis !== undefined ? { waits_for_ais: run.waitsForAis } : {}),
    // V4 start step, Task 75d: the level the debate was asked at, as the API's run read says it (none: a seeded run, read as Plain words).
    ...(level === undefined ? {} : { reading_level: level }),
    // W2-7 (money rule, draft): paused at the month wall until the next month; Continue once it has started.
    ...(run.monthPaused === true && state === "RUNNING" ? { month_pause: monthPause(nextUtcMonth(now), pauseMode === "CAN_CONTINUE") } : {}),
    // V4 start step, Task 81 (branches.ts): a path debate's paths, each one's step line, dots or findings (each fills in the moment it is
    // argued, while the others still work), and the carry-on part; [] while the AIs still choose the paths.
    // A one-company run (as its `one_company` below) shows no checking step on any path, unless its own company checks its points.
    ...(run.paths === undefined ? {} : mockRunPathsPart({ run: run.paths, positionNodeIds: POSITION_NODE_IDS, state,
      elapsedMs: state === "WAITING" ? 0 : now - (run.startedAt ?? now), sinceAnswerMs: now - (run.settleAt ?? now),
      ...(runOneCompanyNow(run, now) && sameCompanyMode === "OFF" ? { oneCompany: true } : {}) })),
    // The end game: "Writing what you asked for", then "Other AIs are checking it"; and the paths of the debate whose writing failed.
    ...answerStepOf(run, state, now),
    ...(state === "FAILED" && run.runRef === END_GAME_FAILED.runRef ? endGameFailedRunPart() : {}),
    // Only AIs from one company take part (the API reads it from the run's receipt and the tree): a run started after the notice, every run
    // with `onecompany=ALL`, and the scenes of `mixed=`.
    ...(runOneCompanyNow(run, now) ? { one_company: true } : {}),
    // Owner review 3 Nov; V4 start step, Task 57c (the contract's RunProjectionSchema.quota_used, last): what a failed run took from the quota.
    ...(state === "FAILED" && run.quotaUsed !== undefined ? { quota_used: run.quotaUsed } : {}),
    // V4 start step, Task 57g (the contract's RunProjectionSchema.continuable, last; Task 57e's `reusable`): Continue would continue it.
    ...(state === "FAILED" && run.continuable === true ? { continuable: true } : {}),
    // V4 start step, Task 57m (the contract's RunProjectionSchema.keeps_failing, last): two continues of it failed again.
    ...(state === "FAILED" && run.keepsFailing === true ? { keeps_failing: true } : {}),
    // The contract's RunProjectionSchema.quota_share_basis_points, last: a finished run's share of its owner's month (made-up figures).
    ...(state === "SETTLED" ? { quota_share_basis_points: MOCK_RUN_SHARE_BASIS_POINTS[run.runRef] ?? 320 } : {}),
    // 0243: what it was expected to take (none on a failed run), what its own work used so far while it runs (growing over two minutes),
    // and once finished what its own work took beside the whole (the rest is its report). Made-up figures.
    ...mockQuotaExpectedPart(run, state, now),
    // UX review finding 24 (design C at the foot of every page; 0274, made up here): while it runs, when it is usually ready, at 60% of
    // the mock's run, so the bar says "Usually ready by" first and "Taking longer than usual" for the rest of the run.
    ...((state === "CLAIMED" || state === "RUNNING" || state === "HOLDING") && run.settleAt !== undefined && run.startedAt !== undefined
      ? { ready_by: new Date(run.startedAt + Math.round((run.settleAt - run.startedAt) * 0.6)).toISOString() } : {})
  };
}

/** The stored expected figure the mock's runs and asks carry, by the `expected` setting; null: none stored. */
function mockQuotaExpected(mode: ExpectedMode = expectedMode) {
  if (mode === "NONE") return null;
  return mode === "FIRST" ? { basis: "FIRST" as const, month_permille: 30, month_low_permille: 20, month_high_permille: 45 }
    : { basis: "MEASURED" as const, month_permille: 30, month_low_permille: 24, month_high_permille: 40 };
}

function mockQuotaExpectedPart(run: MockRun, state: string, now: number): Record<string, unknown> {
  const expected = mockQuotaExpected();
  if (expected === null || state === "FAILED") return {};
  const own = expectedMode === "OVER" ? 510 : 290;
  if (state === "SETTLED") return { quota_expected: expected, quota_own_work_basis_points: Math.min(own, MOCK_RUN_SHARE_BASIS_POINTS[run.runRef] ?? 320) };
  const soFar = state === "RUNNING" ? Math.round(own * Math.min(1, Math.max(0, now - (run.startedAt ?? now)) / 120_000)) : 0;
  return { quota_expected: expected, ...(soFar > 0 ? { quota_so_far_basis_points: soFar } : {}) };
}

/** A few finished runs with their own made-up share; every other finished run shows 3.2%. */
const MOCK_RUN_SHARE_BASIS_POINTS: Readonly<Record<string, number>> = Object.freeze({});

/**
 * Draft (owner's screen review, journey-d2 / journey-f16 / wait-f7): the run read with when the question started, so the
 * waiting card can say "Started 14:31" on any device. Sent on the draft view, and on the normal view only once the
 * contract's own (strict) RunProjection schema accepts it; never while the question waits to start.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function withStartedAt(body: any, run: MockRun, draftView: boolean, now = Date.now()) {
  if (run.startedAt === undefined || stateOf(run, now) === "WAITING") return body;
  const full = { ...body, started_at: iso(run.startedAt) };
  return draftView || C.RunProjectionSchema.safeParse(full).success ? full : body;
}

function nextUtcMonth(now = Date.now()): string {
  const date = new Date(now);
  return iso(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
}

function storyRead(run: MockRun, now = Date.now()) {
  const status = storyStatusOf(run, now);
  const writtenAt = iso(Math.max(run.storyReadyAt ?? 0, run.settleAt ?? 0));
  return seed.story(run.answerId!, status, writtenAt);
}

/**
 * The shelf's draft parts of a row (web-draft.ts DraftShelfRowPartSchema, owner's screen review 3 Nov): the debate it was
 * dug from (the account's dig link; null for a first question), and for an answer the seeded map's four-shade bar and
 * whether its map changed since the person last opened it (here: no last visit recorded yet). Last, Task 79c's two CONTRACT members
 * (owner answer Q33 A): whether the row is a dig made on someone else's public page, and its first pick (public-seed.ts publicDigRowPart),
 * which the website's view keeps when the draft parts are held back.
 */
const SEEDED_MAP_BAR = Object.freeze({ sure: 4, sure_for_case: 5, still_argued: 2, didnt_hold: 1 });
/**
 * The run a row was dug from, as the API's list names it (0204): from the run's investigation, null for its first debate, with
 * whether the dig's first place is a path's and the investigation's first debate; nothing for a run in no investigation or a dig on
 * someone else's public page.
 */
function investigationPart(run: MockRun): { dug_from?: string | null; dig_path_first?: boolean; dig_root?: string } {
  const investigation = run.publicDig === undefined ? investigationOf(run.runRef) : undefined;
  if (investigation === undefined) return {};
  if (investigation.root_run_id === run.runRef) return { dug_from: null };
  const link = investigation.digs.find((record) => record.child_run_id === run.runRef);
  if (link === undefined) return {};
  const first = link.places[0];
  return { dug_from: link.parent_run_id, ...(first === undefined ? {} : { dig_path_first: first.startsWith("path:") }), dig_root: investigation.root_run_id };
}

function shelfPart(run: MockRun, served: boolean, now: number) {
  // A public dig's row names its page only while the dig is on it, as the API's list does.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const onPage = (run.answer as any)?.contribution?.state === "ON_THE_PAGE";
  if (served) return { map_bar: { ...SEEDED_MAP_BAR }, changed_since_visit: !lastVisits.has(run.runRef), ...investigationPart(run), ...publicDigRowPart(run.publicDig, onPage) };
  const working = !["WAITING", "FAILED"].includes(stateOf(run, now));
  return { ...(working && run.startedAt !== undefined ? { started_at: iso(run.startedAt) } : {}), ...investigationPart(run), ...publicDigRowPart(run.publicDig, onPage) };
}

/** A settled run's calls, as its own read counts them (calls-seed.ts); null while it has no answer. */
function mockCallsOf(one: MockRun): ReturnType<typeof mockRunCalls> | null {
  const settled = stateOf(one) === "SETTLED" && one.answer !== undefined ? answerNow(one) : null;
  if (settled === null) return null;
  const dig = settled.dig !== undefined && settled.dig !== null;
  const pathIds: string[] = settled.branches?.paths.map((path: { path_id: string }) => path.path_id) ?? (dig ? ["b1"] : []);
  return mockRunCalls(one.runRef, pathIds, dig);
}

/** A settled run's totals, the run and every dig below it, as its own page and the list both read them; null while it has no answer. */
function mockTotalsOf(run: MockRun): ReturnType<typeof mockRunTotals> | null {
  const own = mockCallsOf(run);
  if (own === null) return null;
  const below: ReturnType<typeof mockRunCalls>[] = [];
  const visit = (parent: string, depth: number): void => {
    if (depth > 10) return;
    for (const link of digLinks.filter((record) => record.parent_run_id === parent)) {
      const child = runs.get(link.child_run_id);
      const counted = child === undefined ? null : mockCallsOf(child);
      if (counted !== null) below.push(counted);
      visit(link.child_run_id, depth + 1);
    }
  };
  visit(run.runRef, 0);
  const isDig = digLinks.some((record) => record.child_run_id === run.runRef);
  return mockRunTotals([own, ...below], isDig);
}

/** A served row's totals line, as the API's list carries it: none on a dig's row (a public one included). */
function listTotalsPart(run: MockRun): { totals?: ReturnType<typeof mockRunTotals> } {
  if (run.publicDig !== undefined || investigationOf(run.runRef)?.digs.some((record) => record.child_run_id === run.runRef) === true
    || digLinks.some((record) => record.child_run_id === run.runRef)) return {};
  const totals = mockTotalsOf(run);
  return totals === null ? {} : { totals };
}

/** A dig of the person's private copy names its public debate on its row, last, as the API's list does (private-copy-seed.ts copyOfRun). */
function copyDigPart(runRef: string): Readonly<{ private_copy_of?: string }> {
  const copyOf = privateCopyMock.copyOfRun(runRef);
  return copyOf === null ? {} : { private_copy_of: copyOf };
}

function answerIndex(limit: number, offset: number, now = Date.now()) {
  const all = [...runs.values()].filter((run) => !deletions.deleted(run.runRef)).sort((left, right) => right.seq - left.seq);
  const served = all.filter((run) => stateOf(run, now) === "SETTLED" && run.answer !== undefined);
  const open = all.filter((run) => stateOf(run, now) !== "SETTLED" && run.failedReason !== TAKEN_BACK);
  return {
    items: served.slice(offset, offset + limit).map((run) => ({
      answer_id: run.answerId!,
      run_ref: run.runRef,
      answer_version: 1,
      question_line: run.question,
      verdict_state: run.answer.verdict_state,
      abstention: null,
      serve_state: "COMPOSED",
      staleness_state: "FRESH",
      builds_on_previous: false,
      created_at_sequence: run.seq,
      models: [...MODELS],
      ...shelfPart(run, true, now),
      ...listTotalsPart(run),
      ...copyDigPart(run.runRef)
    })),
    open_runs: open.map((run) => {
      const projection = runProjection(run, now);
      return {
        run_ref: run.runRef,
        question_line: run.question,
        state: projection.state,
        terminal_reason: projection.terminal_reason,
        created_at_sequence: run.seq,
        ...shelfPart(run, false, now),
        ...copyDigPart(run.runRef)
      };
    }),
    limit,
    offset,
    total: served.length
  };
}

/** A dig's share of today (draft, Q14), in steps of 5: what the mock says a quick look and a thorough dig take. */
const DIG_SHARE_PERCENT = Object.freeze({ quick: 20, thorough: 35 });
/** W2-7 (money rule, draft): what the mock says a new question takes of today. */
const START_SHARE_PERCENT = 15;

/** Owner's screen review (3 Nov, read-f19 / public-f14, draft): the window a share is of: Free's month, else today. */
function shareScopeOf(plan_id: string | null): "PERSON_DAY" | "PERSON_MONTH" {
  return plan_id === "FREE" ? "PERSON_MONTH" : "PERSON_DAY";
}

/**
 * Draft (owner's screen review 3 Nov: read-f19, public-f14, map-f33; web-draft.ts DraftShareScopeSchema): the window a
 * room read's share is measured against. Sent on the draft view, and on the normal view only once the contract's own
 * (strict) room read accepts it, so it never makes the room read fall back and lose its shares.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function withShareScope(body: any, draftView: boolean) {
  if (body.start_share_percent === undefined && body.dig_share_percent === undefined) return body;
  const full = { ...body, share_scope: shareScopeOf(typeof body.plan_id === "string" ? body.plan_id : null) };
  return draftView || C.AskRoomResponseSchema.safeParse(full).success ? full : body;
}

/**
 * The typical share the mock sends beside each share (the contract's TypicalShareSchema), made-up figures in tenths of a
 * percent per path: of the month and, on a paid plan, of today. A thorough dig takes more.
 */
const TYPICAL_PERMILLE_PER_PATH = Object.freeze({ month: 3, monthHigh: 5, day: 14, dayHigh: 22 });

function mockTypicalShare(plan_id: string | null, paths: number, scale = 1) {
  const of = (perPath: number): number => Math.min(1000, Math.max(1, Math.round(perPath * paths * scale)));
  // 0243: a first estimate (expected=FIRST) is a range from about two thirds of the typical figure; a measured one about four fifths.
  const first = expectedMode === "FIRST";
  const low = (perPath: number): number => Math.min(of(perPath), Math.max(1, Math.round(of(perPath) * (first ? 0.66 : 0.8))));
  return {
    month_permille: of(TYPICAL_PERMILLE_PER_PATH.month),
    month_high_permille: of(TYPICAL_PERMILLE_PER_PATH.monthHigh),
    ...(plan_id === "FREE" ? {} : { day_permille: of(TYPICAL_PERMILLE_PER_PATH.day), day_high_permille: of(TYPICAL_PERMILLE_PER_PATH.dayHigh) }),
    month_low_permille: low(TYPICAL_PERMILLE_PER_PATH.month),
    ...(plan_id === "FREE" ? {} : { day_low_permille: low(TYPICAL_PERMILLE_PER_PATH.day) }),
    basis: first ? "FIRST" as const : "MEASURED" as const
  };
}

/** Finding 22 (design C): a longer answer takes a little more; made-up factors per answer length. */
const LENGTH_SCALE: Readonly<Record<string, number>> = Object.freeze({ short: 1, standard: 1.2, detailed: 1.45 });

/**
 * Finding 22 (design C, 14 Dec 2026): how long a debate of 1, 2, … paths usually takes until its answer is ready, made-up whole minutes
 * (deeper and longer take more). None with a first estimate or none at all (MOCK_EXPECTED=FIRST or NONE): "we can't say yet".
 */
function mockReadyMinutes(paths: number, depth: number, answerLength: string | undefined) {
  const extra = answerLength === "detailed" ? 2 : answerLength === "standard" ? 1 : 0;
  const low = Math.min(360, 2 + paths * depth + extra - 1);
  return { low, high: Math.min(360, low + 2 + paths * depth) };
}

/** The start step with its typical share per path count (one per count up to the widest), at the read's depth and answer length. */
function withTypicalShares(step: ReturnType<typeof startStepRoomPart>, plan_id: string | null, depth: number, answerLength?: string) {
  const widest = Math.max(...step.widths.options);
  const scale = depth * (LENGTH_SCALE[answerLength ?? "short"] ?? 1);
  return {
    ...step,
    typical_share_by_paths: Array.from({ length: widest }, (_, index) => mockTypicalShare(plan_id, index + 1, scale)),
    ...(expectedMode === "FIRST" || expectedMode === "NONE" ? {}
      : { ready_minutes_by_paths: Array.from({ length: widest }, (_, index) => mockReadyMinutes(index + 1, depth, answerLength)) })
  };
}

function roomRead(
  mode: RoomMode, now = Date.now(), plan_id: PlanMode = planMode, reserveKept = anyInvestigationOpen(),
  digMode: "quick" | "thorough" | null = null, depth = 1, answerLength?: string
) {
  // Draft words: the person's one reserve is KEPT while an investigation is open; BLOCKED is a FULL day until its reset.
  const reserve = mode === "BLOCKED" ? { reserve: "BLOCKED" as const } : reserveKept ? { reserve: "KEPT" as const } : {};
  // W2-7 (money rule): a read for a new question carries its estimate too, as a share of today. Beside each share, its typical
  // share (a dig's of one path; a new question's of the start step's default width).
  // A dig's read gives its share for each number of paths, 1 to the widest the plan allows (Free 3), as the API does where the start step
  // runs: the one-path share times the count, and the typical share of that many paths.
  const digWidest = Math.min(Math.max(...startStepRoomPart(plan_id, depth, now).widths.options), plan_id === "FREE" ? 3 : 7);
  const share = digMode !== null
    ? { dig_share_percent: DIG_SHARE_PERCENT[digMode], dig_typical_share: mockTypicalShare(plan_id, 1, digMode === "thorough" ? 2 : 1),
      dig_share_by_paths: Array.from({ length: digWidest }, (_, index) => Math.min(100, DIG_SHARE_PERCENT[digMode] * (index + 1))),
      dig_typical_share_by_paths: Array.from({ length: digWidest }, (_, index) => mockTypicalShare(plan_id, index + 1, digMode === "thorough" ? 2 : 1)) }
    : publicDigShareMode === "ON" ? { dig_share_percent: DIG_SHARE_PERCENT.quick, dig_typical_share: mockTypicalShare(plan_id, 1) }
      : { start_share_percent: START_SHARE_PERCENT,
        start_typical_share: mockTypicalShare(plan_id, startStepRoomPart(plan_id, depth, now).widths.default,
          depth * (LENGTH_SCALE[answerLength ?? "short"] ?? 1)) };
  const plan = {
    plan_id,
    // shape_settings is left out on purpose: the contract allows only `true` or absent, and absent means "off".
    answer_words: { short: 300, standard: 700, detailed: 1500 },
    length_settings: true,
    // V4 start step, Task 80 (owner answer Q8): 20, or the next version 30 s into the room scene SITEUPDATED (start-step.ts).
    settings_version: startSettingsVersion(now),
    ...reserve,
    ...share,
    // V4 start step, Task 80: the step before Start (How wide and each path count's share at this depth), on a new question's read
    // only; a dig's read carries its own share instead (the contract allows one estimate per read).
    ...("start_share_percent" in share ? { start_step: withTypicalShares(startStepRoomPart(plan_id, depth, now), plan_id, depth, answerLength) } : {})
  };
  // Finding 22 (design C): with no figure stored (MOCK_EXPECTED=NONE), a new question's read carries no share at all, as a team-funded
  // person's does, so the start step says it cannot estimate and shows the quota now.
  if (expectedMode === "NONE" && "start_share_percent" in plan) {
    const loose = plan as Record<string, unknown>;
    delete loose.start_share_percent;
    delete loose.start_typical_share;
    const { share_by_paths: _shares, typical_share_by_paths: _typical, ready_minutes_by_paths: _minutes, ...bare } = loose.start_step as Record<string, unknown>;
    loose.start_step = bare;
  }
  // One builder per room word (a table: the source law wants a default and an exhaustive fall-through in any switch).
  const rooms: Readonly<Record<RoomMode, () => Record<string, unknown>>> = {
    FITS: () => ({ room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, ...plan }),
    CLOSE: () => ({ room: "CLOSE", scope: "PERSON_DAY", resets_at: nextUtcMidnight(now), waiting_run_ref: null, ...plan }),
    FULL: () => ({ room: "FULL", scope: "PERSON_DAY", resets_at: nextUtcMidnight(now), waiting_run_ref: null, ...plan }),
    ALREADY_WAITING: () => ({ room: "ALREADY_WAITING", scope: "PERSON_DAY", resets_at: waitsUntil(now), waiting_run_ref: RUN_WAITING, ...plan }),
    // Draft: a closing found no credits left, so everything waits for the day's limit to reset.
    BLOCKED: () => ({ room: "FULL", scope: "PERSON_DAY", resets_at: nextUtcMidnight(now), waiting_run_ref: null, ...plan }),
    // W2-7 (money rule, draft): the day is used up (perhaps by running work that borrowed); new starts wait for its reset.
    WAIT_RESET: () => ({
      room: "FULL", scope: "PERSON_DAY", resets_at: nextUtcMidnight(now), waiting_run_ref: null, ...plan, new_starts: "BLOCKED_UNTIL_RESET"
    })
  };
  return rooms[mode]();
}

/** GET /v1/billing/subscription: Plus, subscribed four days ago, inside its 14 days until withdrawn; none on Free. */
function billingSubscription(now = Date.now()) {
  if (planMode === "FREE") return { subscription: null };
  const day = 86_400_000;
  const started = now - 4 * day;
  const open = withdrawnAt === null;
  return {
    subscription: {
      plan_id: "PLUS", status: open ? "ACTIVE" : "WITHDRAWN", cancel_requested: false,
      current_period_end: open ? iso(started + 30 * day) : null, renews_on: open ? iso(started + 30 * day) : null,
      renewal_total: open ? "24.20" : null, currency: "EUR", scheduled_downgrade_plan_id: null,
      withdrawal_open_until: open ? iso(started + 14 * day) : null,
      withdrawal_last_day: open ? iso(started + 13 * day).slice(0, 10) : null,
      started_on: iso(started).slice(0, 10),
      can_upgrade: open, can_change_card: open, can_revoke_cancel: false, can_buy_new: !open
    }
  };
}


function billingUsage(now = Date.now(), plan_id: PlanMode = planMode, usage: UsageMode = usageMode) {
  const date = new Date(now);
  const daysToMonday = ((8 - date.getUTCDay()) % 7) || 7;
  // W2-7 (money rule, draft): BORROWED is the day after the running debate went past it: 104% used, 4% of tomorrow's taken.
  // Only a paid plan's day and week borrow (the money rule); Free counts the month alone (plan-windows.ts).
  const borrowed = usage === "BORROWED" && plan_id !== "FREE";
  // V4 start step, Task 80: the calls before Start count in the quota even without Start, so the usage moves with them
  // (start-step.ts startStepUsedPercent: made-up steps; a replayed reading moves nothing). The contract's read stops at 110%.
  const moved = startStepUsedPercent();
  const at = (percent: number): number => Math.min(110, percent + moved);
  return {
    plan_id,
    windows: windowsForPlan(plan_id, [
      { scope: "PERSON_DAY", percent: at(borrowed ? 104 : 14), resets_at: nextUtcMidnight(now) },
      { scope: "PERSON_WEEK", percent: at(borrowed ? 47 : 31), resets_at: iso(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + daysToMonday)) },
      { scope: "PERSON_MONTH", percent: at(borrowed ? 16 : 9), resets_at: nextUtcMonth(now) }
    ]),
    ...(borrowed ? { borrowed: [borrowNotice(RUN_RUNNING, nextUtcMidnight(now))] } : {})
  };
}

/** The register's default plans (packages/register/src/billing-plans.ts), in US dollars, for no place yet. */
const BILLING_PLANS = Object.freeze({
  currency: "USD",
  place: { country: null, status: "COUNTRY_NEEDED" },
  tax: null,
  plans: [
    { plan_id: "FREE", net_prices: { USD: "0.00", EUR: "0.00", RON: "0.00" }, total_price: null, allowance_vs_plus: "0.04" },
    { plan_id: "PLUS", net_prices: { USD: "20.00", EUR: "20.00", RON: "100.00" }, total_price: null, allowance_vs_plus: "1" },
    { plan_id: "PRO", net_prices: { USD: "50.00", EUR: "50.00", RON: "250.00" }, total_price: null, allowance_vs_plus: "3" },
    { plan_id: "MAX", net_prices: { USD: "200.00", EUR: "200.00", RON: "1000.00" }, total_price: null, allowance_vs_plus: "15" }
  ]
});

/**
 * The mock's tax table: each EU country's standard VAT rate (2026), which a Romanian seller charges every EU consumer
 * through the OSS, and Texas's sales tax by ZIP; none elsewhere, where the seller is not registered.
 */
const MOCK_TAX_RATES: Readonly<Record<string, Readonly<{ name: string; basisPoints: number }>>> = {
  AT: { name: "USt.", basisPoints: 2_000 }, BE: { name: "VAT", basisPoints: 2_100 }, BG: { name: "VAT", basisPoints: 2_000 },
  CY: { name: "VAT", basisPoints: 1_900 }, CZ: { name: "DPH", basisPoints: 2_100 }, DE: { name: "MwSt.", basisPoints: 1_900 },
  DK: { name: "moms", basisPoints: 2_500 }, EE: { name: "VAT", basisPoints: 2_400 }, ES: { name: "IVA", basisPoints: 2_100 },
  FI: { name: "ALV", basisPoints: 2_550 }, FR: { name: "TVA", basisPoints: 2_000 }, GR: { name: "ΦΠΑ", basisPoints: 2_400 },
  HR: { name: "PDV", basisPoints: 2_500 }, HU: { name: "ÁFA", basisPoints: 2_700 }, IE: { name: "VAT", basisPoints: 2_300 },
  IT: { name: "IVA", basisPoints: 2_200 }, LT: { name: "PVM", basisPoints: 2_100 }, LU: { name: "TVA", basisPoints: 1_700 },
  LV: { name: "PVN", basisPoints: 2_100 }, MT: { name: "VAT", basisPoints: 1_800 }, NL: { name: "btw", basisPoints: 2_100 },
  PL: { name: "VAT", basisPoints: 2_300 }, PT: { name: "IVA", basisPoints: 2_300 }, RO: { name: "VAT", basisPoints: 2_100 },
  SE: { name: "moms", basisPoints: 2_500 }, SI: { name: "DDV", basisPoints: 2_200 }, SK: { name: "DPH", basisPoints: 2_300 }
};

/** The register's own plans row, for the currency each country pays in (RO: lei; the euro countries: euro; else dollars). */
const REGISTER_PLANS = billingPlansFromValue(BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value, BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.sourceRef);

/** With MOCK_QUADERNO_API_KEY_PATH, every country's tax comes from Quaderno (the sandbox by default); else the table. */
const QUADERNO = quadernoPricingFromKeyFile({
  plans: REGISTER_PLANS, keyPath: process.env.MOCK_QUADERNO_API_KEY_PATH, baseUrl: process.env.MOCK_QUADERNO_BASE_URL,
  log: (line) => process.stderr.write(line)
});

/**
 * Terms §12, as GET /v1/billing/plans answers: the plans priced for the place asked (?country=), in that place's
 * currency, each with its total including that place's tax. In the US and Canada (owner, 8 Dec 2026) the place is
 * TAX_AT_PAYMENT: no total, the cards show our price before tax and the checkout adds the billing address's tax. Until
 * the place is known no total is sent, and the pricing page shows no paid price and asks for the country.
 */
function billingPlans(countryParam: string | null, quaderno?: QuadernoPriced | null) {
  const country = (countryParam ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/u.test(country)) return BILLING_PLANS;
  const currency = priceCurrencyFor(REGISTER_PLANS, country);
  if (country === "US" || country === "CA") return { ...BILLING_PLANS, currency, place: { country, status: "TAX_AT_PAYMENT" } };
  if (quaderno !== undefined) {
    // Quaderno's own answer for the place; none yet is no price, as the API's TAX_UNAVAILABLE.
    if (quaderno === null) return { ...BILLING_PLANS, currency, place: { country, status: "TAX_UNAVAILABLE" } };
    return {
      currency, place: { country, status: "PRICED" }, tax: quaderno.tax,
      plans: BILLING_PLANS.plans.map((plan) => ({ ...plan, total_price: quaderno.totals[plan.plan_id as PlanId] }))
    };
  }
  const rate = MOCK_TAX_RATES[country];
  const basisPoints = rate?.basisPoints ?? 0;
  const withTax = (net: string) => {
    const cents = Math.round(Number(net) * 100);
    return ((cents + Math.floor((cents * basisPoints + 5_000) / 10_000)) / 100).toFixed(2);
  };
  return {
    currency,
    place: { country, status: "PRICED" },
    tax: { country, tax_name: rate?.name ?? "VAT", tax_rate_bp: basisPoints, tax_status: rate === undefined ? "NOT_REGISTERED" : "TAXABLE" },
    plans: BILLING_PLANS.plans.map((plan) => ({ ...plan, total_price: withTax(plan.net_prices[currency]) }))
  };
}

/** The code's own country policy, which the plans list's `purchase` follows as the API's does. */
const COUNTRY_POLICY = countryPolicyFromValue(COUNTRY_POLICY_DEPLOYMENT_REGISTER_ROW.value, COUNTRY_POLICY_DEPLOYMENT_REGISTER_ROW.sourceRef);

/**
 * The plans list with its `purchase`, as the API decides it: nothing with no country; the country's own rule; then, for
 * a signed-in browser, the buyer rule (`MOCK_BUYER`). So `?country=KR` is COUNTRY_CLOSED and `?country=DE` OPEN. A US
 * state or Canadian province is refused by the checkout alone, from the billing address.
 */
function withPurchase<T extends { place: { country: string | null } }>(answer: T, signedIn: boolean) {
  const { country } = answer.place;
  if (country === null) return answer;
  const purchase = !countryRule(COUNTRY_POLICY, country).pay ? "COUNTRY_CLOSED"
    : signedIn && buyerMode === "REFUSE" ? "INVITED_ONLY" : "OPEN";
  return { ...answer, purchase };
}

const DEPLOYMENT = Object.freeze({
  register: { register_version: 20, rows: [] },
  scorecards: [],
  model_ledger: [],
  fleet: { state: "UNAVAILABLE", reason: "NO_TYPED_FLEET_SOURCE" }
});

function inspection(answer: { answer_id: string; composed_text: { segment_id: string }[] }) {
  return {
    answer_id: answer.answer_id,
    answer_version: 1,
    conformance: {
      outcome: "PASS",
      coverage_mode: "EXHAUSTIVE",
      segment_results: answer.composed_text.map((segment) => ({ segment_id: segment.segment_id, state: "JUDGED", conforms: true }))
    },
    segment_suppressions: [],
    shadow_suppressions: []
  };
}

function ledgerDigest(answer: { answer_id: string; run_ref: string; nodes: { node_id: string }[] }) {
  return {
    answer_id: answer.answer_id,
    run_ref: answer.run_ref,
    work_items: answer.nodes.map((node) => ({ node_ref: node.node_id, status: "READY", reason: null })),
    entries: []
  };
}

function askAccepted(run: MockRun, waiting: boolean) {
  // 0243: the figure stored with the hold or the place in line, which the map page shows from Start on.
  const expected = mockQuotaExpected();
  const stored = expected === null ? {} : { quota_expected: expected };
  return waiting
    ? { run_ref: run.runRef, status: "WAITING", waits_until: waitsUntil(), waiting_scope: "PERSON_DAY", ...stored,
      ...(run.waitsForAis === undefined ? {} : { waits_for_ais: run.waitsForAis }) }
    : { run_ref: run.runRef, status: "QUEUED", ...stored };
}

function alreadyWaiting() {
  return { error: "ASK_ALREADY_WAITING", message: "ASK_ALREADY_WAITING", run_ref: RUN_WAITING, waits_until: waitsUntil() };
}

function languageOffer(question: string) {
  const proposed = question.replace(/#mix/giu, "").replace(/\s{2,}/gu, " ").trim() || question;
  return {
    error: "QUESTION_LANGUAGE_CHOICE_NEEDED",
    message: "QUESTION_LANGUAGE_CHOICE_NEEDED",
    offer: {
      // The page sends this back in question_language_choice.check_ref, whose grammar is "<part>.<part>".
      check_ref: `mockoffer.${randomBytes(12).toString("base64url")}`,
      main_language: { code: "en", name: "English" },
      languages_seen: [{ code: "en", name: "English" }, { code: "ro", name: "Romanian" }],
      proposed_question: proposed
    }
  };
}

function runEvent(runRef: string, seq: number, type: string, payload: Record<string, unknown>) {
  return { event_id: `${runRef}:${seq}`, event_type: type, run_ref: runRef, subject_ref: null, at_sequence: seq, payload };
}

// ---------------------------------------------------------------------------------------------------------------
// Draft fields (web-draft.ts): sent only when the contract already accepts them, else held back. /__mock/draft/<path>
// always shows the full body.
// ---------------------------------------------------------------------------------------------------------------

/** Whether this mock's contract already knows the draft fields (W1-6 merged and the names agree). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const draftServed = (schema: any, full: unknown, strip: (body: any) => any) => contractOrDraft(schema, full, strip).draft;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const checkAnswerDraft = (answer: any): string[] => answerDraftProblems(answer);

/** W2-7: the draft parts of a run read (its month pause) and of the usage read (its borrow notices), when there. */
const draftPart = (key: string, schema: { safeParse: (body: unknown) => { success: boolean; error?: { issues: unknown } } }) => ({
  safeParse: (body: unknown) => {
    const value = (body as Record<string, unknown>)[key];
    return value === undefined ? { success: true } : schema.safeParse(value);
  }
});
const runPauseDraft = draftPart("month_pause", DraftMonthPauseSchema);
const runQuotaDraft = draftPart("quota_used", DraftRunQuotaUsedSchema);
/** A run read's draft parts: its month pause (W2-7), and on a failed run its `quota_used` (owner review 3 Nov). */
const runDraftSchema = {
  safeParse: (body: unknown) => {
    const pause = runPauseDraft.safeParse(body);
    return pause.success ? runQuotaDraft.safeParse(body) : pause;
  }
};
const runStartDraftSchema = draftPart("started_at", DraftRunStartedAtSchema);
const usageDraftSchema = draftPart("borrowed", DraftUsageBorrowsSchema);

function investigationBody(investigation: Investigation) {
  return {
    investigation_id: investigation.investigation_id,
    root_run_id: investigation.root_run_id,
    state: investigation.state,
    digs: investigation.digs.map((record) => ({ ...record, places: [...record.places] })),
    closings: investigation.closings.map((closing) => ({ ...closing }))
  };
}

/**
 * A question's visibility read. public-f26: the click-test's setting `/__mock/set?publicstate=…` wins for every question
 * of the asker's when it is set to anything but PRIVATE (the draft view then adds the stage, public-seed.ts visibilityOf).
 * Otherwise (report-f15) a Free question goes public once it is finished and its check passed, so its own read says
 * PUBLISHED; "#private" in a Free question plays a question its check kept private. Every other question is private.
 */
function runVisibility(run: MockRun, draft: boolean): Record<string, unknown> {
  const pressed = publishedRuns.get(run.runRef);
  if (pressed !== undefined) return { state: "PUBLISHED", public_ref: pressed };
  if (publicState !== "PRIVATE") {
    const seen = visibilityOf(publicState, draft, publicPage);
    // Migration 0206: why, beside KEPT_PRIVATE, from the click-test's `refusal`.
    const reason = reasonOfMode(refusalMode);
    return seen.public_stage === "KEPT_PRIVATE" && reason !== undefined ? { ...seen, public_stage_reason: reason } : seen;
  }
  if (run.web !== "FREE" || /#private/iu.test(run.question) || stateOf(run) !== "SETTLED") {
    // As the API: `may_publish` only on a finished private debate that is not a dig and did not run on Free.
    return { state: "PRIVATE", public_ref: null, ...(mayPublish(run) ? { may_publish: true } : {}) };
  }
  return { state: "PUBLISHED", public_ref: `f3${run.runRef.slice(2)}` };
}

/** A dig of the person's own debate, or one made on someone else's public page: never published. */
function runIsDig(run: MockRun): boolean {
  return run.publicDig !== undefined || (run.answer as { dig?: unknown } | undefined)?.dig !== undefined;
}

/** The owner may press Publish on it (the API's visibility read, packages/db readOwnedVisibility): finished, not a dig, not run on Free. */
function mayPublish(run: MockRun): boolean {
  return stateOf(run) === "SETTLED" && run.monthPaused !== true && !runIsDig(run) && run.web !== "FREE" && !publishedRuns.has(run.runRef);
}

/** GET /v1/runs/{id}/investigation as the website reads it (R22 W5-1): each closing as a report version, the current one the newest finished. */
function investigationReports(investigation: Investigation) {
  const root = runs.get(investigation.root_run_id);
  // Each version carries the answer's end game, or else its advice line, as the API puts them on it at the read (rewrite-seed.ts).
  const versions = investigation.closings.map((closing) => servedReportVersion(closing,
    { free: root?.web === "FREE", arabic: root?.language?.tag === "ar", end_game: root?.answer?.end_game, advice_line: root?.answer?.advice_line }));
  const finished = investigation.closings.filter((closing) => closing.report === "READY").at(-1);
  return {
    investigation_id: investigation.investigation_id, root_run_id: investigation.root_run_id, state: investigation.state, digs: investigation.digs.length,
    versions, current: finished?.report_version ?? null,
    // V4 start step, Task 81 (public-f25; branches.ts): whether the person's next "Write my report" would be the debate's first report
    // (Task 56b's flag, the owner's read): false under `#reportwaits` in the debate's question, else true until a report version exists.
    first_closing_left: mockFirstClosingLeft({ question: root?.question ?? "", versions: versions.length })
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Startup check: every seeded body must pass the website's own schema, or the mock refuses to start.
// ---------------------------------------------------------------------------------------------------------------

// 0157 (D1): one statement of reasons, so Settings' notices page has something to show: a staff hide of the seeded debate, on a report, held for review.
const MODERATION_STATEMENTS = Object.freeze({ statements: [{ statement_id: "57a7e000-0000-4000-8000-000000000001", kind: "DEBATE_HIDDEN", public_ref: PUBLIC_REF,
  happened_at: "2026-11-05T10:00:00.000Z", piece_kind: null, hidden_now: true,
  ground: { recorded: true, interim: true, grounds: ["REVIEW_HOLD"], suspected: ["HATE_SPEECH"], sources: ["REPORT_BUTTON"], automated_detection: true, automated_decision: false, law: null },
  facts: [], facts_deleted: false, quote: null, places: [] }] });

function startupCheck(): number {
  let count = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const check = (label: string, schema: any, body: unknown) => {
    const result = schema.safeParse(body);
    if (!result.success) {
      throw new Error(`MOCK_SEED_INVALID: ${label} does not pass its contract schema:\n${JSON.stringify(result.error.issues, null, 2)}`);
    }
    count += 1;
  };
  check("GET /v1/session", C.SessionSchema, SESSION);
  for (const sample of digCheckSamples()) check(sample.label, sample.schema, sample.body);
  for (const sample of privateCopySamples(publicDebates.get(PUBLIC_REF))) check(sample.label, sample.schema, sample.body);
  check("GET /v1/account/email", C.AccountEmailSchema, ACCOUNT_EMAIL);
  check("GET /v1/auth/age-confirmation", C.AgeConfirmationStatusSchema, { status: "confirmed" });
  const passkeyAfterSignIn = passkeyAfterSignInSamples();
  check("POST /v1/auth/login (first step)", C.LoginContinuationResponseSchema, passkeyAfterSignIn.continuation);
  check("POST /v1/auth/passkeys/after-sign-in", C.StepUpResponseSchema, passkeyAfterSignIn.grant);
  check("POST /v1/auth/passkeys/enrollment/options", C.PasskeyRegistrationOptionsResponseSchema, passkeyAfterSignIn.options);
  check("GET /v1/account/auth-methods", C.AuthMethodsResponseSchema, passkeyAfterSignIn.methods);
  check("POST /v1/account/recovery-codes/regenerate", C.RecoveryCodesResponseSchema, passkeyAfterSignIn.recoveryCodes);
  check("GET /v1/auth/sessions", C.SessionListSchema, passkeyAfterSignIn.sessions);
  check("POST /v1/auth/login/email-code/send", C.EmailSignInCodeSentResponseSchema, passkeyAfterSignIn.codeSent);
  check("GET /v1/account/new-passkeys", C.NewPasskeysResponseSchema, passkeyAfterSignIn.newPasskeys);
  check("POST /v1/account/email-codes/off", C.EmailCodesResponseSchema, passkeyAfterSignIn.emailCodes);
  check("POST /v1/auth/passkeys/step-up/options", C.PasskeyAuthenticationOptionsResponseSchema, passkeyAfterSignIn.authenticationOptions);
  check("POST /v1/auth/step-up (TRUST_PASSKEY)", C.StepUpResponseSchema, passkeyAfterSignIn.confirmGrant);
  check("POST /v1/auth/step-up/email-code/send", C.EmailConfirmCodeSentResponseSchema, passkeyAfterSignIn.codeSent);
  check("409 PASSKEY_NOT_YET_TRUSTED", C.PasskeyNotYetTrustedSchema, passkeyAfterSignIn.notYetTrusted);
  check("GET /v1/account/export", C.DataExportStatusSchema, passkeyAfterSignIn.exportStatus);
  check("GET /v1/account/sensitive-data-consent", C.SensitiveDataConsentStatusSchema, { status: "given" });
  check("GET /v1/account/help-improve", C.ImproveSettingSchema, improveSetting());
  check("GET /v1/account/legal-status", C.LegalStatusResponseSchema, { must_accept: [] });
  check("GET /v1/account/moderation-statements", C.ModerationStatementsSchema, MODERATION_STATEMENTS);
  check("GET /v1/geo/availability", C.GeoAvailabilityResponseSchema, { signup: true, pay: true, service: true });
  check("GET /v1/public/ai-providers", C.PublicAiProvidersResponseSchema, { companies: ["anthropic", "openai", "xai"] });
  // The dig brief (dig-brief.ts): each kind of point's made-up brief, and the scene with no question to the person.
  for (const place of ["w", "o:0", "p:n-mix", "path:n-mix", "open:n-renew"]) {
    for (const scene of ["AI", "PLAIN"] as const) {
      const brief = mockDigBrief(place, scene);
      check(`POST /v1/asks/dig-brief ${place} ${scene}`, C.DigBriefResponseSchema, { source: "AI", brief, candidate_paths: mockCandidatePaths(place, brief) });
    }
  }
  // Upvotes (public-votes.ts): the list as the mock serves it at its start, and the vote routes' answers, built aside.
  const votes = publicVoteSamples([...publicDebates.values()]);
  check("GET /v1/public/debates", C.PublicDebateListSchema, votes.list);
  check("PUT /v1/public/debates/{id}/vote", C.PublicVoteAnswerSchema, votes.cast);
  check("DELETE /v1/public/debates/{id}/vote", C.PublicVoteAnswerSchema, votes.withdrawn);
  check("GET /v1/account/public-debate-votes", C.OwnPublicVotesSchema, votes.own);
  check("GET /v1/account/own-public-debates/{id} (own)", C.OwnPublicDebateSchema, { run_id: RUN_PUBLIC_OWN });
  check("GET /v1/account/own-public-debates/{id} (not own)", C.OwnPublicDebateSchema, { run_id: null });
  for (const debate of publicDebates.values()) check(`GET /v1/public/debates/${String(debate.public_ref)}`, C.PublicDebateSchema, debate);
  // public-d2 A (draft): every chip of the public read's draft field is a contract suggestion, with or without its "dug near" day.
  for (const entry of PUBLIC_DIG_SUGGESTIONS) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const { dug_on: _on, dug_ref: _ref, ...suggestion } of entry.suggestions as readonly any[]) {
      check(`GET /v1/public/debates/${PUBLIC_REF} (draft dig_suggestions ${String(suggestion.suggestion_id)})`, DraftDigSuggestionSchema, suggestion);
    }
  }
  check("GET /v1/deployment", C.DeploymentSchema, DEPLOYMENT);
  // A draft body must pass the draft schema whole, and today's contract once its draft fields are held back.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const checkDraft = (label: string, schema: any, full: unknown, strip: (body: any) => any, draftSchema: any) => {
    check(`${label} (draft)`, draftSchema, full);
    check(label, schema, contractOrDraft(schema, full, strip).body);
  };
  for (const plan of PLAN_MODES) {
    for (const mode of ROOM_MODES) {
      for (const reserve of [true, false]) {
        for (const dig of [null, "quick", "thorough"] as const) {
          const room = roomRead(mode, Date.now(), plan, reserve, dig);
          checkDraft(`GET /v1/asks/room (${plan}, ${mode}, reserve ${reserve}, dig ${dig})`, C.AskRoomResponseSchema,
            withShareScope(room, true), stripRoom, DraftRoomPartSchema);
          check(`GET /v1/asks/room (${plan}, ${mode}, reserve ${reserve}, dig ${dig}, normal view)`, C.AskRoomResponseSchema, withShareScope(room, false));
        }
      }
    }
    for (const usage of USAGE_MODES) {
      checkDraft(`GET /v1/billing/usage (${plan}, ${usage})`, C.BillingUsageResponseSchema, billingUsage(Date.now(), plan, usage), stripUsage,
        usageDraftSchema);
    }
  }
  check("GET /v1/billing/plans", C.BillingPlansResponseSchema, BILLING_PLANS);
  check("GET /v1/billing/subscription", C.BillingSubscriptionResponseSchema, billingSubscription());
  check("GET /v1/billing/invoices", C.BillingInvoicesResponseSchema, { invoices: [] });
  check("POST /v1/billing/subscription/withdraw", C.BillingWithdrawResponseSchema, { refund: "18.00", currency: "EUR" });
  // The Owner's Gates tab (gates-seed.ts): the five example gates.
  check("GET /v1/admin/gates", C.GatesPageSchema, gatesPage());
  for (const country of ["DE", "RO", "US", "CA", "JP", "KR"] as const) {
    check(`GET /v1/billing/plans?country=${country}`, C.BillingPlansResponseSchema, withPurchase(billingPlans(country), true));
  }
  // The shelf's draft parts (owner's screen review, 3 Nov) pass their draft schema, and today's contract once held back.
  const index = answerIndex(50, 0);
  const shelfProblems = answerIndexDraftProblems(index);
  if (shelfProblems.length > 0) throw new Error(`MOCK_SEED_INVALID: GET /v1/answers draft fields:\n${shelfProblems.join("\n")}`);
  check("GET /v1/answers", C.AnswerIndexSchema, contractOrDraft(C.AnswerIndexSchema, index, stripAnswerIndex).body);
  for (const run of runs.values()) {
    checkDraft(`GET /v1/runs/${run.runRef}`, C.RunProjectionSchema, runProjection(run), stripRun, runDraftSchema);
    // The normal view as its route sends it: a failed run's quota_used is the contract's own since Task 57c, so it stays; the
    // question's share never makes the read fall back and lose its month pause.
    const normalRun = contractOrDraft(C.RunProjectionSchema, withStartedAt(runProjection(run), run, false), stripRun).body;
    check(`GET /v1/runs/${run.runRef} (normal view)`, C.RunProjectionSchema, normalRun);
    if (run.monthPaused === true && stateOf(run) === "RUNNING" && !("month_pause" in normalRun)) {
      throw new Error(`MOCK_SEED_INVALID: GET /v1/runs/${run.runRef} (normal view) lost its month pause`);
    }
    check(`GET /v1/runs/${run.runRef}/visibility`, C.RunVisibilitySchema, runVisibility(run, false));
    for (const state of PUBLIC_STATES) check(`GET /v1/runs/${run.runRef}/visibility (${state})`, C.PublicationTransitionSchema, visibilityOf(state, false));
    check(`GET /v1/runs/${run.runRef}/last-visit`, C.LastVisitSchema, { seen_at: null, items: null });
    check(`GET /v1/runs/${run.runRef}/dig-links`, C.DigLinksSchema, digLinksOf(run.runRef));
    const investigation = investigationOf(run.runRef);
    if (investigation !== undefined) {
      check(`GET /v1/runs/${run.runRef}/investigation (draft)`, DraftInvestigationSchema, investigationBody(investigation));
      check(`GET /v1/runs/${run.runRef}/investigation`, C.InvestigationReportsSchema, investigationReports(investigation));
    }
    if (run.answer === undefined) continue;
    const problems = checkAnswerDraft(run.answer);
    if (problems.length > 0) throw new Error(`MOCK_SEED_INVALID: GET /v1/answers/${run.answerId} draft fields:\n${problems.join("\n")}`);
    check(`GET /v1/answers/${run.answerId}`, C.AnswerSchema, contractOrDraft(C.AnswerSchema, run.answer, stripAnswer).body);
    // dig-f2 (climb=PLAY): every step of the played climb is a whole answer the contract takes, draft fields and all, so the
    // website gets the rewrites (a body the contract refused would be sent without them).
    const climbs = [DIG_RUNS.root, DIG_RUNS.levelOne, DIG_RUNS.levelTwo, DIG_RUNS.levelThree] as string[];
    for (let step = 0; climbs.includes(run.runRef) && step <= 3; step += 1) {
      const full = answerNow(run, T0 + step * CLIMB_STEP_MS, T0);
      const climbProblems = checkAnswerDraft(full);
      if (climbProblems.length > 0) throw new Error(`MOCK_SEED_INVALID: GET /v1/answers/${run.answerId} (climb step ${String(step)}):\n${climbProblems.join("\n")}`);
      check(`GET /v1/answers/${run.answerId} (climb step ${String(step)})`, C.AnswerSchema, full);
    }
    if (run.mainAnswerReadyAt !== undefined) {
      for (const at of [run.mainAnswerReadyAt - 1, run.mainAnswerReadyAt]) {
        check(`GET /v1/answers/${run.answerId} (main answer at ${iso(at)})`, C.AnswerSchema, contractOrDraft(C.AnswerSchema, answerNow(run, at), stripAnswer).body);
      }
    }
    for (const status of ["WRITING", "READY", "READY_WITH_RESERVATION", "UNAVAILABLE"] as const) {
      check(`GET /v1/answers/${run.answerId}/story (${status})`, C.AnswerStorySchema, seed.story(run.answerId!, status, iso(T0)));
    }
    check(`GET /v1/answers/${run.answerId}/disclosure`, C.AnswerDisclosureSchema, seed.disclosure(run.answerId!));
    check(`GET /v1/answers/${run.answerId}/inspection`, C.InspectionSchema, inspection(run.answer));
    check(`GET /v1/answers/${run.answerId}/ledger-digest`, C.ExecutionLedgerDigestSchema, ledgerDigest(run.answer));
    for (const node of run.answer.nodes) {
      check(`GET /v1/answers/${run.answerId}/nodes/${node.node_id}`, C.NodeSchema, contractOrDraft(C.NodeSchema, node, stripNode).body);
    }
  }
  const probe = { runRef: "probe", question: "probe", seq: 1 } as MockRun;
  check("POST /v1/asks (QUEUED)", C.AskAcceptedSchema, askAccepted(probe, false));
  check("POST /v1/asks (WAITING)", C.AskAcceptedSchema, askAccepted(probe, true));
  check("POST /v1/asks 422 ASK_ALREADY_WAITING", C.AskAlreadyWaitingSchema, alreadyWaiting());
  check("POST /v1/asks 409 QUESTION_LANGUAGE_CHOICE_NEEDED", C.QuestionLanguageChoiceNeededSchema, languageOffer("A #mix question"));
  check("GET /v1/account/reading-level", C.ReadingLevelStateSchema, { reading_level: readingLevel });
  // V4 start step, Task 80b (saved-questions.ts): the saved-question routes' answers over the #pickup scene, on Plus and on Free.
  const saved = savedQuestionSamples();
  check("GET /v1/account/saved-questions", C.SavedQuestionListSchema, saved.list);
  check("POST and PUT /v1/account/saved-questions", C.SavedQuestionWrittenSchema, saved.written);
  for (const read of saved.reads) {
    check(`GET /v1/account/saved-questions/${read.id} (${read.state})`, C.SavedQuestionReadSchema, read);
    check(`GET /v1/account/saved-questions/${read.id} (${read.state}, its document)`, C.SavedQuestionDocSchema, read.doc);
  }
  for (const type of ["run.accepted", "run.running", "run.terminal"]) {
    check(`event ${type}`, C.RunEventSchema, runEvent(RUN_RUNNING, 1, type, { state: "SETTLED" }));
  }
  // The seed must still hold every node the README promises.
  const nodeIds = new Set(runs.get(RUN_SETTLED)!.answer.nodes.map((node: { node_id: string }) => node.node_id));
  for (const id of SEED_NODE_IDS) if (!nodeIds.has(id)) throw new Error(`MOCK_SEED_INVALID: node ${id} missing`);
  // V4 start step, Task 80: every scene's lists, the menus, combine, fit, the clarify replies and the room's start step (start-step.ts).
  count += startStepSelfCheck();
  // V4 start step, Task 81 (branches.ts): every kind of path debate's run read, each second from the ask to 40 s after its answer; and its
  // answer (its web part named by path id), during the carry-on's digs, its report and after.
  count += mockPathRunSelfCheck();
  for (const id of POSITION_NODE_IDS) if (!nodeIds.has(id)) throw new Error(`MOCK_SEED_INVALID: a path's root ${id} is missing`);
  for (const sample of mockPathRunSamples()) {
    const base = seed.answer({ answerId: ANSWER_SETTLED, runRef: RUN_SETTLED, question: "A path debate", askedAt: iso(T0), servedAt: iso(T0),
      web: sample.free ? "FREE" : "PAID" });
    const answer = { ...base, ...mockAnswerPathsPart({ run: sample, positionNodeIds: POSITION_NODE_IDS, web: base.web }) };
    const label = `GET /v1/answers/{id} (a path debate, ${sample.startPaths?.source ?? "RUN_BUILT"}, ${String(sample.scene)})`;
    const problems = checkAnswerDraft(answer);
    if (problems.length > 0) throw new Error(`MOCK_SEED_INVALID: ${label} draft fields:\n${problems.join("\n")}`);
    for (const since of [0, 25_000, 35_000]) {
      check(`${label} ${String(since)} ms after it`, C.AnswerSchema, { ...answer, ...mockAnswerCarryOn({ run: sample, sinceAnswerMs: since }) });
    }
  }
  return count;
}

const CHECKED = startupCheck();

// ---------------------------------------------------------------------------------------------------------------
// HTTP plumbing
// ---------------------------------------------------------------------------------------------------------------

function logRequest(method: string, path: string, status: number, note = ""): void {
  if (QUIET) return;
  process.stderr.write(`[mock] ${method} ${path} ${status}${note === "" ? "" : ` ${note}`}\n`);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sendJson(req: IncomingMessage, res: ServerResponse, status: number, body: unknown, schema?: any, extraHeaders: Record<string, string | string[]> = {}): void {
  let finalStatus = status;
  let finalBody = uncheckedBody(uncheckedMode, sameCompanyBody(sameCompanyMode, body, (ref) => publicDebates.get(ref)), (ref) => publicDebates.get(ref));
  if (schema !== undefined) {
    const result = schema.safeParse(finalBody);
    if (!result.success) {
      // Never send a body the website would refuse: say so loudly instead.
      process.stderr.write(`[mock] RESPONSE FAILED ITS SCHEMA for ${req.method} ${req.url}: ${JSON.stringify(result.error.issues)}\n`);
      finalStatus = 500;
      finalBody = { error: "MOCK_RESPONSE_INVALID", message: "The mock built a body that fails the contract schema; see the mock's log." };
    }
  }
  const text = JSON.stringify(finalBody);
  res.writeHead(finalStatus, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": String(Buffer.byteLength(text)),
    ...extraHeaders
  });
  res.end(text);
  logRequest(req.method ?? "GET", req.url ?? "", finalStatus);
}

function sendEmpty(req: IncomingMessage, res: ServerResponse, status: number, extraHeaders: Record<string, string | string[]> = {}): void {
  res.writeHead(status, { "cache-control": "no-store", ...extraHeaders });
  res.end();
  logRequest(req.method ?? "GET", req.url ?? "", status);
}

function notFound(req: IncomingMessage, res: ServerResponse, code: string, message: string): void {
  sendJson(req, res, 404, { error: code, message });
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > 1_048_576) {
        reject(new Error("PAYLOAD_TOO_LARGE"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (text.trim() === "") return resolveBody(null);
      try {
        resolveBody(JSON.parse(text));
      } catch {
        reject(new Error("INVALID_JSON"));
      }
    });
    req.on("error", reject);
  });
}

/** The proxy passes these exact cookie forms only (app/api/[...path]/route.ts lawfulSetCookie). */
function sessionCookies(): string[] {
  const token = () => randomBytes(32).toString("base64url"); // 43 characters of [A-Za-z0-9_-]
  return [
    `__Host-debateai-session=${token()}; Path=/; Max-Age=1209600; HttpOnly; Secure; SameSite=Lax`,
    `__Host-debateai-csrf=${token()}; Path=/; Max-Age=1209600; Secure; SameSite=Lax`
  ];
}

function clearedSessionCookies(): string[] {
  const gone = "Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
  return [
    `__Host-debateai-session=; ${gone}; HttpOnly; Secure; SameSite=Lax`,
    `__Host-debateai-csrf=; ${gone}; Secure; SameSite=Lax`
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// The run event stream (Server-Sent Events)
// ---------------------------------------------------------------------------------------------------------------

const openStreams = new Set<ServerResponse>();
/** The live line's stand-in (live-line.ts): changes are made by hand at /__mock/live-line. */
const liveLine = new LiveLineStandIn();

function streamEvents(req: IncomingMessage, res: ServerResponse, run: MockRun): void {
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" });
  let seq = 0;
  const emit = (type: string, payload: Record<string, unknown>) => {
    seq += 1;
    const event = runEvent(run.runRef, seq, type, payload);
    C.RunEventSchema.parse(event);
    res.write(`id: ${event.event_id}\ndata: ${JSON.stringify(event)}\n\n`);
  };
  const state = stateOf(run);
  if (state === "SETTLED" || state === "FAILED") {
    // A finished run: replay its record and close (the classic page reads this to the end).
    emit("run.accepted", {});
    emit("run.running", {});
    emit("run.terminal", state === "FAILED" ? { state: "FAILED", reason: run.failedReason } : { state: "SETTLED" });
    res.end();
    logRequest(req.method ?? "GET", req.url ?? "", 200, `(event replay, ${state})`);
    return;
  }
  openStreams.add(res);
  res.write(": mock event stream open\n\n");
  emit("run.accepted", {});
  if (state !== "WAITING") emit("run.running", {});
  const ping = setInterval(() => res.write(": ping\n\n"), 15_000);
  let settle: ReturnType<typeof setTimeout> | null = null;
  const close = () => {
    clearInterval(ping);
    if (settle !== null) clearTimeout(settle);
    openStreams.delete(res);
  };
  // A dig paused under dig=PAUSE settles only after Continue (its far time would overflow the timer, so none is set).
  if (state === "RUNNING" && run.settleAt !== undefined && run.monthPaused !== true) {
    settle = setTimeout(() => {
      emit("run.terminal", { state: "SETTLED" });
      close();
      res.end();
    }, Math.max(0, run.settleAt - Date.now()));
  }
  req.on("close", close);
  res.on("close", close);
  logRequest(req.method ?? "GET", req.url ?? "", 200, `(event stream open, ${state})`);
}

// ---------------------------------------------------------------------------------------------------------------
// POST /v1/asks
// ---------------------------------------------------------------------------------------------------------------

function effectiveAskMode(): Exclude<AskMode, "AUTO"> {
  if (askMode !== "AUTO") return askMode;
  if (roomMode === "FULL" || roomMode === "BLOCKED" || roomMode === "WAIT_RESET") return "WAITING";
  if (roomMode === "ALREADY_WAITING") return "ALREADY_WAITING";
  return "ACCEPT";
}

// Decisions 29 and 31, dynamic step 2 (POST /v1/asks/clarify): since V4 start step Task 80 in start-step.ts (mockClarify), with version 2's
// members, the scenes #none, #fail, #slow, #late, #purposeonly and #nopurpose, and read-f1's reworded second reading.

const publicReportsWriting = new Map<string, number>();
/** Decision 13: the Free notices the asks said they showed, for the click-test to read in `/__mock/state`. */
let freeNotices = 0;

/** A dig, or a brief, on a page the `digstale=` scene makes out of date: its refusal, with the page changed from here on; null when there is none. */
function staleDigRefusal(at: DigStaleAt, place: Readonly<{ public_ref: string; dig_ref?: string | undefined; places: readonly string[] }>): ReturnType<typeof staleRefusalOf> | null {
  if (digStaleScene === "OFF" || digStaleAt !== at) return null;
  if (!staleSeeds.has(place.public_ref)) {
    const seeded = publicDebates.get(place.public_ref);
    if (seeded === undefined) return null;
    staleSeeds.set(place.public_ref, seeded);
    const next = stalePageOf(seeded, digStaleScene, place);
    if (next === null) publicDebates.delete(place.public_ref);
    else publicDebates.set(place.public_ref, next);
    if (digStaleScene === "UNDER_REVIEW") staleHidden.add(place.public_ref);
  }
  return staleRefusalOf(digStaleScene);
}

function resetStalePages(): void {
  for (const [publicRef, seeded] of staleSeeds) publicDebates.set(publicRef, seeded);
  staleSeeds.clear();
  staleHidden.clear();
}

/** The public page a dig on the person's own map lands on, when the map's question is public. */
function ownMapPublicRef(runRef: string | undefined): string | null {
  const run = runRef === undefined ? undefined : runs.get(runRef);
  const visibility = run === undefined ? null : runVisibility(run, false);
  return visibility?.state === "PUBLISHED" ? String(visibility.public_ref) : null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function publicDigRefusal(parent: any, planTier: string): Readonly<{ status: number; error: string; extra: object }> | null {
  const debate = publicDebates.get(parent.public_ref);
  if (debate === undefined) return { status: 404, error: "RUN_NOT_FOUND", extra: {} };
  if (planTier === "free" && (parent.picks?.length ?? 0) > C.FREE_DIG_PICKS_MAX) return { status: 400, error: C.DIG_FREE_PICKS_MAX, extra: { picks_max: C.FREE_DIG_PICKS_MAX } };
  if (publicMode === "TOO_DEEP") return { status: 409, error: C.DIG_TOO_DEEP, extra: { level_max: C.DIG_LEVEL_MAX } };
  if (publicMode === "REPORT_WRITING") return { status: 409, error: "PUBLIC_DEBATE_REPORT_WRITING", extra: {} };
  // A path a dig added from a card under the main question is one of the debate's own (the API's publicPathIndexOf).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const shown: readonly any[] = parent.dig_ref === undefined ? [...debate.story_short?.paths ?? [], ...(debate.contributions ?? []).filter((one: any) => one.added_path === true)]
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    : (debate.contributions ?? []).find((contribution: any) => contribution.update_ref === parent.dig_ref)?.dig_paths ?? [];
  // An open point of the page's answer, by the place its read gave it: alone, on the debate itself, one dig at a time.
  const point = publicPointAnswer(mockReviewed(debate), parent, heldPublicCards(debate));
  if (point !== undefined) {
    if ("error" in point) return { ...point, extra: {} };
    if (roomMode === "FULL" || roomMode === "BLOCKED" || roomMode === "WAIT_RESET") return { status: 409, error: "PUBLIC_DEBATE_WAITS_FOR_RESET", extra: {} };
    publicCardsDug.add(`${String(parent.public_ref)}|${point.card}`);
    return null;
  }
  // A narrower point a dig left open ("open:<path>") is dug as a dig on its path, while the page shows a point open there (the API's admitPublicDig).
  const openUnder = (parent.places as readonly string[]).map((candidate) => C.openPointPathOf(candidate)).find((under) => under !== null) ?? null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (openUnder !== null && !(debate.open_now ?? []).some((item: any) => item.kind === "STILL_OPEN" && item.under === openUnder)) {
    return { status: 400, error: "PUBLIC_DIG_NEEDS_A_PATH", extra: {} };
  }
  const place = openUnder ?? (parent.places as readonly string[]).find((candidate) => candidate.startsWith("path:"))?.slice("path:".length);
  // A dig on one card under the main question, or on several linked ones (the API's admitPublicDig): what would change the answer or an objection
  // the page shows (a public page never has the "+ N more" list), every place and pick on those cards, on the debate itself; one dig per card.
  const cards = place === undefined ? publicCardsOf(debate, parent) : null;
  if (cards !== null) {
    if (planTier === "free" && cards.length > C.FREE_DIG_PICKS_MAX) return { status: 400, error: C.DIG_FREE_PICKS_MAX, extra: { picks_max: C.FREE_DIG_PICKS_MAX } };
    for (const card of cards) {
      const named = cards.length === 1 ? {} : { card };
      if (publicCardIsDug(debate, card)) return { status: 409, error: "PUBLIC_DIG_CARD_DUG", extra: named };
      if (heldPublicCards(debate).includes(card)) return { status: 409, error: "PUBLIC_DIG_CARD_DIGGING", extra: named };
    }
  } else if (place === undefined || !shown.some((path) => path.position_ref === place)) return { status: 400, error: "PUBLIC_DIG_NEEDS_A_PATH", extra: {} };
  if (roomMode === "FULL" || roomMode === "BLOCKED" || roomMode === "WAIT_RESET") return { status: 409, error: "PUBLIC_DEBATE_WAITS_FOR_RESET", extra: {} };
  // The mock's digs never finish: a card it admitted stays someone's, so a second press on it reads as someone digging it.
  for (const card of cards ?? []) publicCardsDug.add(`${String(parent.public_ref)}|${card}`);
  return null;
}

function withMoreObjections(): void {
  const answer = publicDebates.get(PUBLIC_REF)?.answer;
  if (answer !== undefined) answer.residual_objections = [...new Set([...answer.residual_objections, ...MORE_OBJECTIONS])];
}

/** Whether a dig already took this card: its path is on the page. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function publicCardIsDug(debate: any, card: string): boolean {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (debate.contributions ?? []).some((one: any) => (one.added_path === true && one.position_ref === C.publicAddedPathRefOf(card)) || one.joined_cards?.includes(card) === true);
}

/** The cards of a page somebody is digging: those the mock admitted a dig on, and, in the `publiccards=DIGGING` scene, its second objection. */
// `points`: with the open points of no path too, which a page is told of only when it says it knows them.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function heldPublicCards(debate: any, points = true): readonly string[] {
  const mine = [...publicCardsDug].flatMap((one) => (one.startsWith(`${String(debate.public_ref)}|`) ? [one.slice(one.indexOf("|") + 1)] : []));
  const theirs = publicCardsMode === "DIGGING" && debate.answer?.residual_objections?.[1] !== undefined ? ["o:1"] : [];
  return [...new Set([...mine, ...theirs])].filter((card) => !publicCardIsDug(debate, card) && (points || !C.PUBLIC_OPEN_POINT_PLACE.test(card)));
}

/** The cards under the main question the mock admitted a dig on, by page and place. */
const publicCardsDug = new Set<string>();

/** The cards under the main question the person's own dig of their map names: what would change the answer, an objection, a path left out. */
function ownRootCards(parent: Readonly<{ places: readonly string[]; picks?: readonly Readonly<{ place: string }>[] | undefined }>): readonly string[] {
  const all = [...new Set([...parent.places, ...(parent.picks ?? []).map((pick) => pick.place)])];
  return all.every((place) => /^(?:w|o:\d+|more-.+)$/u.test(place)) ? all : [];
}

/** The cards under the main question a public page's dig names, in the site's order; null when one is no card the page shows with text. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function publicCardsOf(debate: any, parent: any): readonly string[] | null {
  const named = new Set<string>(parent.places as readonly string[]);
  if (named.size === 0 || named.size > C.LINKED_PUBLIC_CARDS_MAX || parent.dig_ref !== undefined
    || ((parent.picks ?? []) as readonly { place: string }[]).some((pick) => !named.has(pick.place))) return null;
  const story = String(debate.story_short?.change?.text ?? "").trim();
  const text = (place: string): string => place === "w" ? (story.length > 0 ? story : String(debate.answer?.reversal_point ?? "").trim())
    : /^o:(?:0|[1-9][0-9]*)$/u.test(place) ? String(debate.answer?.residual_objections?.[Number(place.slice(2))] ?? "").trim() : "";
  const rank = (place: string): number => (place === "w" ? -1 : Number(place.slice(2)));
  return [...named].every((place) => text(place).length > 0) ? [...named].sort((a, b) => rank(a) - rank(b)) : null;
}

/** A path's text on a public page now: its newest contribution's, else the story's (or its dig's own) first text. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function currentPublicLine(debate: any, place: string, digRef: string | null): string | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: readonly any[] = debate.contributions ?? [];
  const last = rows.filter((row) => row.position_ref === place).at(-1);
  if (last !== undefined) return String(last.line);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (digRef === null) return debate.story_short?.paths?.find((path: any) => path.position_ref === place)?.line ?? null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return rows.find((row) => row.update_ref === digRef)?.dig_paths?.find((path: any) => path.position_ref === place)?.line ?? null;
}

/**
 * CHECKING while the dig runs and for a few seconds after; then ON_THE_PAGE and the page changes (the digger's answer carries the new text as its
 * `rewrite`, so the page's card shows before and after), or, with "#refuse" in the view, KEPT_PRIVATE and it does not; with "#confirm", ON_THE_PAGE with
 * the path's text as it was and nothing changed (the card says "Confirmed: the answer holds.").
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
/**
 * The page's path a public dig lands on, as the API's admission names it (apps/api/src/public-tree.ts admitPublicDig): a path place's path, a
 * narrower point's path ("open:<path>"), the path of the picks' places, or, for a dig on one card under the main question, the path that card
 * adds (`publicAddedPathRefOf`). Null when none fits.
 */
function publicDigPlaceOf(parent: Readonly<{ places: readonly string[]; picks?: readonly Readonly<{ place: string }>[] }>): string | null {
  const all = [...parent.places, ...(parent.picks ?? []).map((pick) => pick.place)];
  const path = all.find((place) => place.startsWith("path:"))?.slice("path:".length);
  if (path !== undefined) return path;
  const open = all.map((place) => C.openPointPathOf(place)).find((under) => under !== null);
  if (open !== undefined && open !== null) return open;
  // Linked cards add one path, named by the first of them in the site's order: what would change the answer, then the objections.
  const cards = [...new Set(all)].sort((a, b) => (a === "w" ? -1 : b === "w" ? 1 : Number(a.slice(2)) - Number(b.slice(2))));
  return C.publicAddedPathRefOf(cards[0] ?? "");
}

function startPublicCheck(run: MockRun, parent: any, question: string, settleAt: number): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const answer = run.answer as any;
  answer.contribution = { public_ref: parent.public_ref, state: "CHECKING" };
  const settle = setTimeout(() => {
    if (/#refuse/iu.test(question)) {
      answer.contribution = { public_ref: parent.public_ref, state: "KEPT_PRIVATE" };
      return;
    }
    if (run.publicNothingNew !== undefined) run.publicNothingNew = { decidedAt: iso(Date.now()) };
    const pathPlace = (parent.places as readonly string[]).find((candidate) => candidate.startsWith("path:"));
    // A narrower point a dig left open ("open:<path ref>") lands on its path.
    const openUnder = (parent.places as readonly string[]).map((candidate) => C.openPointPathOf(candidate)).find((under) => under !== null) ?? null;
    // A dig on a card under the main question names no path: the stand-in adds one only for linked cards, and says the dig is on the page.
    if (pathPlace === undefined && openUnder === null) {
      const page = publicDebates.get(parent.public_ref);
      const cards = publicCardsOf(page, parent) ?? [];
      const ref = cards.length > 1 ? C.publicAddedPathRefOf(cards[0]!) : null;
      if (ref !== null) {
        const row = contributionOf(ref, null, randomUUID(), iso(Date.now()).slice(0, 10), parent.picks?.[0]?.text ?? "");
        page.contributions = [...(page.contributions ?? []), { ...row, added_path: true, joined_cards: cards, joined_count: cards.length }];
        page.dug_cards = [...(page.dug_cards ?? []), ...cards.map((place) => ({ place, position_ref: ref }))];
      }
      answer.contribution = { public_ref: parent.public_ref, state: "ON_THE_PAGE", rewrite: null };
      return;
    }
    const place = openUnder ?? pathPlace!.slice("path:".length);
    const debate = publicDebates.get(parent.public_ref);
    if (/#confirm/iu.test(question)) {
      answer.contribution = { public_ref: parent.public_ref, state: "ON_THE_PAGE", rewrite: contributionRewriteOf(null, currentPublicLine(debate, place, parent.dig_ref ?? null)) };
      return;
    }
    const added = contributionOf(place, parent.dig_ref ?? null, randomUUID(), iso(Date.now()).slice(0, 10), parent.picks?.[0]?.text ?? "");
    answer.contribution = { public_ref: parent.public_ref, state: "ON_THE_PAGE", rewrite: contributionRewriteOf(added, null) };
    debate.contributions = [...(debate.contributions ?? []), added];
  }, Math.max(0, settleAt - Date.now()) + PUBLIC_CHECK_MS);
  settle.unref();
}

async function postAsk(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let body: unknown;
  try {
    body = await readJsonBody(req);
  } catch (failure) {
    // A fixed code, never the error's own text (CodeQL js/stack-trace-exposure, PR #224).
    const tooLarge = failure instanceof Error && failure.message === "PAYLOAD_TOO_LARGE";
    const code = tooLarge ? "PAYLOAD_TOO_LARGE" : "MALFORMED_REQUEST";
    sendJson(req, res, tooLarge ? 413 : 400, { error: code, message: code });
    return;
  }
  // A dig may name its parent (DRAFT field `parent`, web-draft.ts). Today's ask rules read the rest; once the contract
  // knows `parent` (W1-6), the whole body passes AskRequestSchema and the parent is read from it.
  const whole = C.AskRequestSchema.safeParse(body);
  const split = whole.success ? { ask: body, parent: (body as { parent?: unknown }).parent } : splitAsk(body);
  const parsed = whole.success ? whole : C.AskRequestSchema.safeParse(split.ask);
  const parentParsed = split.parent === undefined ? null : DraftAskParentSchema.safeParse(split.parent);
  const mode = effectiveAskMode();
  const log = (outcome: string, runRef: string | null) => {
    process.stdout.write(`${JSON.stringify({
      mock: "ask", at: iso(Date.now()), valid: parsed.success && parentParsed?.success !== false, outcome, run_ref: runRef, body,
      ...(parsed.success ? {} : { issues: parsed.error.issues }),
      ...(parentParsed === null || parentParsed.success ? {} : { parent_issues: parentParsed.error.issues })
    })}\n`);
  };
  if (!parsed.success || parentParsed?.success === false) {
    log("REFUSED_MALFORMED", null);
    sendJson(req, res, 400, {
      error: "MALFORMED_REQUEST", message: "The ask does not pass AskRequestSchema (or its draft parent does not pass DraftAskParentSchema).",
      issues: parsed.success ? parentParsed?.error?.issues : parsed.error.issues
    });
    return;
  }
  const parent: DraftAskParent | null = parentParsed === null ? null : parentParsed.data as DraftAskParent;
  // An open point by the server's own name for it is taken from nobody, on either road.
  for (const asked of [parent, parsed.data.public_parent]) {
    const serverMade = asked == null ? null : serverMadePlaceRefusal(asked);
    if (serverMade !== null) {
      log("REFUSED_PUBLIC_DIG_NEEDS_A_PATH", null);
      sendJson(req, res, serverMade.status, serverMade.body);
      return;
    }
  }
  // Decision 13: a dig named by a public page, refused as POST /v1/asks refuses it, before anything starts.
  const publicParent = parsed.data.public_parent;
  // A dig kept private (private-copy-seed.ts): the box ticked on the public page, or a dig under a place one of the copy's digs found. It is
  // refused as the API's Start refuses it, or runs as the person's own dig, on their copy and never on the public page.
  {
    // The box ticked on a map (`parent.keep_private`): only the author's own map of their public debate, as the API decides it; anywhere
    // else refused with KEEP_PRIVATE_PLACE_INVALID (400).
    const authorKeepsPrivate = parent !== null && (parent as { keep_private?: boolean }).keep_private === true;
    if (authorKeepsPrivate && (publicParent !== undefined || !ownRunIsPublic(parent!.parent_run_id))) {
      log("REFUSED_KEEP_PRIVATE_PLACE_INVALID", null);
      sendJson(req, res, 400, { error: "KEEP_PRIVATE_PLACE_INVALID", message: "KEEP_PRIVATE_PLACE_INVALID" }, C.PrivateCopyStartRefusedSchema);
      return;
    }
    const heldRunRef = randomUUID();
    const copyStart = privateCopyMock.startOf({ ...(publicParent === undefined ? {} : { publicParent }), ...(authorKeepsPrivate ? { authorKeepsPrivate: true as const } : {}),
      ...(parent === null ? {} : { parentRunId: parent.parent_run_id, parentPlaces: parent.places, ...(parent.picks === undefined ? {} : { parentPicks: parent.picks }) }) }, heldRunRef);
    if (copyStart !== null) {
      if (copyStart.kind === "REFUSED") {
        log(`REFUSED_PRIVATE_COPY`, null);
        sendJson(req, res, copyStart.answer.status, copyStart.answer.body, copyStart.answer.schema === undefined ? undefined : C[copyStart.answer.schema]);
        return;
      }
      const now = Date.now();
      const places = publicParent?.places ?? parent?.places ?? [];
      const run = settledRun({ runRef: heldRunRef, answerId: randomUUID(), question: parsed.data.question_line.trim(), seq: nextSeq++, askedAt: now,
        settleAt: now + RUN_SECONDS * 1000, storyReadyAt: now + (RUN_SECONDS + POSTED_STORY_SECONDS) * 1000, web: parsed.data.plan_tier === "free" ? "FREE" : "PAID",
        dig: digPartOf({ parent_run_id: RUN_SETTLED, places, mode: publicParent?.mode ?? parent?.mode ?? "quick", picks: publicParent?.picks ?? parent?.picks } as DraftAskParent, 1) });
      log("QUEUED_PRIVATE_DIG", heldRunRef);
      sendJson(req, res, 202, { ...askAccepted(run, false), ...copyStart.extra }, C.AskAcceptedSchema);
      return;
    }
  }
  {
    const own = ownMapPublicRef(parent?.parent_run_id);
    const stale = publicParent !== undefined ? staleDigRefusal("START", publicParent)
      : own === null ? null : staleDigRefusal("START", { public_ref: own, places: parent!.places });
    if (stale !== null) {
      log(`REFUSED_${stale.body.message}`, null);
      sendJson(req, res, stale.status, stale.body);
      return;
    }
  }
  {
    // The person's own map of their public debate: the cards under its main question their dig takes, one or linked, as the API admits them.
    const own = ownMapPublicRef(parent?.parent_run_id);
    const cards = own === null ? [] : ownRootCards(parent!);
    const taken = own === null ? undefined : cards.find((card) => heldPublicCards(publicDebates.get(own)).includes(card));
    if (taken !== undefined) {
      log("REFUSED_PUBLIC_DIG_CARD_DIGGING", null);
      sendJson(req, res, 409, { error: "PUBLIC_DIG_CARD_DIGGING", message: "PUBLIC_DIG_CARD_DIGGING", ...(cards.length === 1 ? {} : { card: taken }) });
      return;
    }
    for (const card of cards) publicCardsDug.add(`${own!}|${card}`);
  }
  if (publicParent !== undefined) {
    const refusal = publicDigRefusal(publicParent, parsed.data.plan_tier);
    if (refusal !== null) {
      log(`REFUSED_${refusal.error}`, null);
      sendJson(req, res, refusal.status, { error: refusal.error, ...(refusal.error === "RUN_NOT_FOUND" ? {} : { message: refusal.error }), ...refusal.extra });
      return;
    }
  }
  // Task 79c (owner answer Q33 A): the mock's public debates are someone else's, so a dig sent with `public_parent` is a dig made on
  // someone else's public page; "Your maps" shows it as its own card with its first pick (none: a dig of the whole path).
  const publicPlace = publicParent === undefined ? null : publicDigPlaceOf(publicParent);
  const publicDig = publicParent === undefined ? undefined
    : Object.freeze({ pick: publicParent.picks?.[0]?.text ?? null, publicRef: publicParent.public_ref, place: publicPlace });
  // V4 start step, Task 80 (ask-f2 and owner answer Q14; choose-d2 and owner answer Q8; start-step.ts): a Free new question without the
  // notice is held for it (403), and the paths chosen before Start are read back (another plan's STALE, more than the room's widest
  // after a site update NARROWED, an edited question line goes on), before anything starts.
  const startRefusal = startAskRefusal({ ask: parsed.data, newQuestion: parent === null && publicParent === undefined, plan: planMode });
  if (startRefusal !== null) {
    log(`REFUSED_${startRefusal.error}`, null);
    sendJson(req, res, startRefusal.status, { error: startRefusal.error, message: startRefusal.error });
    return;
  }
  if (parent !== null && !runs.has(parent.parent_run_id)) {
    log("PARENT_NOT_FOUND", null);
    sendJson(req, res, 404, { error: "RUN_NOT_FOUND", message: "RUN_NOT_FOUND" });
    return;
  }
  // W3-4 (dig model revision §2): a dig is its parent's level + 1; past DIG_LEVEL_MAX it is refused before anything starts.
  const levelMax: number = typeof C.DIG_LEVEL_MAX === "number" ? C.DIG_LEVEL_MAX : 10;
  const digLevel = parent === null ? 0 : digLevelOfRun(parent.parent_run_id) + 1;
  if (digLevel > levelMax) {
    log("DIG_TOO_DEEP", null);
    sendJson(req, res, 409, { error: "DIG_TOO_DEEP", message: "DIG_TOO_DEEP", level_max: levelMax },
      ...(C.DigTooDeepSchema === undefined ? [] : [C.DigTooDeepSchema]));
    return;
  }
  // An open point of the answer: it comes alone, and it must stand in the answer in force. Its link keeps the path beside it, as the API writes it.
  const named = parent === null ? [] : [...parent.places, ...(parent.picks ?? []).map((pick) => pick.place)];
  const openPoint = parent === null || !named.some((place) => place.startsWith("eg:")) ? undefined
    : named.length === 1 ? openPointOfAnswer(runs.get(parent.parent_run_id)?.answer, named[0]!) : "NOT_ALONE" as const;
  if (openPoint === null || openPoint === "NOT_ALONE") {
    const error = openPoint === null ? C.DIG_OPEN_POINT_GONE : C.DIG_PICKS_ONE_PATH;
    log(error, null);
    sendJson(req, res, 400, { error, message: error }, openPoint === null ? C.DigOpenPointGoneSchema : C.DigPicksOnePathSchema);
    return;
  }
  // One of no path, on the person's own map of their public debate, is taken by its first dig as a card is: a second press starts nothing.
  const ownPage = ownMapPublicRef(parent?.parent_run_id);
  const pointsPage = ownPage === null ? undefined : publicDebates.get(ownPage);
  const pointCard = openPoint === undefined || pointsPage === undefined ? null : openPointCardOf(runs.get(parent!.parent_run_id)?.answer, named[0]!);
  if (pointCard !== null) {
    if (heldPublicCards(pointsPage).includes(pointCard)) {
      log("REFUSED_PUBLIC_DIG_CARD_DIGGING", null);
      sendJson(req, res, 409, { error: "PUBLIC_DIG_CARD_DIGGING", message: "PUBLIC_DIG_CARD_DIGGING" });
      return;
    }
    publicCardsDug.add(`${ownPage!}|${pointCard}`);
  }
  // The question check, once the dig is admitted as the API admits it (start-step.ts startAskPersonalRefusal): `#personal` plays its
  // refusal for an ask whose text will be public, with the wording in brackets after it when there is one.
  const personalRefusal = startAskPersonalRefusal({ ask: parsed.data, newQuestion: parent === null && publicParent === undefined, plan: planMode,
    publicDig: publicParent !== undefined || (parent !== null && ownRunIsPublic(parent.parent_run_id)) });
  if (personalRefusal !== null) {
    log("REFUSED_QUESTION_NOT_STARTED", null);
    sendJson(req, res, 422, personalRefusal);
    return;
  }
  if (parsed.data.free_public_notice === true && parent === null && publicParent === undefined) freeNotices += 1;
  const ask = parsed.data;
  const question: string = ask.question_line.trim();
  // Task 75d (owner, 5 Nov): the level the run is kept at, as POST /v1/asks keeps it: a dig on a public page the page's, a dig its
  // debate's, a new question the level it was asked at.
  const askedLevel = publicParent !== undefined ? publicLevelOf(publicParent.public_ref)
    : parent !== null ? askedLevels.get(parent.parent_run_id) : ask.depth_params.readingLevel;
  const wantsLanguageChoice = mode === "LANGUAGE_CHOICE" || /#mix/iu.test(question);
  if (wantsLanguageChoice && ask.question_language_choice === undefined) {
    log("LANGUAGE_CHOICE_NEEDED", null);
    sendJson(req, res, 409, languageOffer(question), C.QuestionLanguageChoiceNeededSchema);
    return;
  }
  // `ask=ONE_COMPANY`: only one company's AIs can be reached, so an ask (a new question or a dig) without the person's sign that they saw
  // the notice is held with 409 ASK_ONE_COMPANY_NOTICE_REQUIRED, nothing started; the same ask with `one_company_notice: true` goes on.
  // The same ask with `wait_for_others: true` waits for the others, and `ask=AIS_BUSY` makes an ask that says `may_wait` wait for its AIs;
  // `ais=BACK` then starts them all. A person's sixth one is refused, as on the API.
  const waitsForAis = mode === "ONE_COMPANY" && ask.wait_for_others === true ? "ONE_COMPANY" as const
    : mode === "AIS_BUSY" && ask.may_wait === true ? "BUSY" as const : undefined;
  if (waitsForAis !== undefined && [...runs.values()].filter((run) => run.waitsForAis !== undefined).length >= WAITING_FOR_AIS_MAX) {
    log("ASK_WAITING_LIMIT", null);
    sendJson(req, res, 422, { error: "ASK_WAITING_LIMIT", message: "ASK_WAITING_LIMIT" });
    return;
  }
  if (mode === "ONE_COMPANY" && ask.one_company_notice !== true && waitsForAis === undefined) {
    log("REFUSED_ASK_ONE_COMPANY_NOTICE_REQUIRED", null);
    sendJson(req, res, 409, { error: "ASK_ONE_COMPANY_NOTICE_REQUIRED", message: "ASK_ONE_COMPANY_NOTICE_REQUIRED" });
    return;
  }
  if (mode === "ALREADY_WAITING") {
    log("ASK_ALREADY_WAITING", RUN_WAITING);
    sendJson(req, res, 422, alreadyWaiting(), C.AskAlreadyWaitingSchema);
    return;
  }
  // V4 start step, Task 80b (saved-questions.ts): the ask is accepted (every way on from here answers 202), so the question kept as
  // not started yet leaves the list, as the API removes it right after the ask is accepted; a refused ask keeps it.
  // A debate that waits has not started: its question is kept away from the list until it does, or until its person takes the debate back.
  const now = Date.now();
  const runRef = randomUUID();
  if (ask.saved_question_id !== undefined) {
    if (mode === "WAITING") holdSavedQuestion(ask.saved_question_id, runRef);
    else removeSavedQuestionAtStart(ask.saved_question_id);
  }
  if (askedLevel !== undefined) askedLevels.set(runRef, askedLevel);
  // The person saw the one-company notice and started anyway: this run's reads say so (`ask=ONE_COMPANY`).
  if (ask.one_company_notice === true) oneCompanyRuns.add(runRef);
  const seq = nextSeq++;
  // A new question opens its own investigation; a dig with a parent joins (and reopens) its parent's, as the server
  // will once W3-2 lands. The page's after-start link (POST /v1/runs/{id}/dig-links) does the same.
  const join = (child: string) => {
    if (parent === null) openInvestigation(child);
    else linkDig(parent.parent_run_id, { child_run_id: child, places: [...parent.places, ...(openPoint?.path_id == null ? [] : [`path:${openPoint.path_id}`])], mode: parent.mode }, now);
  };
  if (mode === "WAITING") {
    const run = addRun({ runRef, question, seq, waiting: true, ...(publicDig === undefined ? {} : { publicDig }) });
    join(runRef);
    log(parent === null ? "WAITING" : "WAITING_DIG", runRef);
    sendJson(req, res, 202, askAccepted(run, true), C.AskAcceptedSchema);
    return;
  }
  // Owner review 3 Nov (dig=FAIL): a new dig runs its time, then fails "stopped partway" (and its draft view says it took
  // some quota), so the click-test can try it again and see a second failure.
  // `dig=ONE_COMPANY_AT_PICKUP`: a new dig is stopped at its first pickup because only one company's AIs could be reached (set aside, its
  // quota not used), as the runner stops it.
  if (parent !== null && digEndMode === "ONE_COMPANY_AT_PICKUP") {
    const run = addRun({ runRef, question, seq, failedReason: "RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP", failsAt: now + 2_000, quotaUsed: "NONE" });
    join(runRef);
    log("QUEUED_DIG_STOPPED_AT_PICKUP", runRef);
    sendJson(req, res, 202, askAccepted(run, false), C.AskAcceptedSchema);
    return;
  }
  if (parent !== null && digEndMode === "FAIL") {
    const run = addRun({ runRef, question, seq, failedReason: DIG_FAILED_REASON, failsAt: now + RUN_SECONDS * 1000, quotaUsed: "SOME" });
    join(runRef);
    log("QUEUED_DIG_WILL_FAIL", runRef);
    sendJson(req, res, 202, askAccepted(run, false), C.AskAcceptedSchema);
    return;
  }
  // V4 start step, Task 81 (branches.ts): a new question is a path debate, as on the API with the start step on: one path per path sent at
  // Start, or, with none sent, the AIs choose for 8 s and name their own. Its paths fill in one by one; the answer comes 6 s after the last.
  // A dig keeps its MOCK_RUN_SECONDS and today's answer.
  const pathRun = parent === null && publicParent === undefined ? mockPathRunOf(ask) : undefined;
  const settleAt = now + (pathRun === undefined ? RUN_SECONDS * 1000 : mockPathRunMs(pathRun));
  // Free never searches; "#webfail" in the question plays a debate whose search failed.
  const web: WebCase = ask.plan_tier === "free" ? "FREE" : /#webfail/iu.test(question) ? "FAILED" : "PAID";
  const run = settledRun({
    runRef, answerId: randomUUID(), question, seq, askedAt: now, settleAt,
    storyReadyAt: settleAt + POSTED_STORY_SECONDS * 1000, web,
    ...(pathRun === undefined ? {} : { paths: pathRun }),
    // W3-4: a dig's answer says its level and its picks, so its own map knows how deep it is.
    ...(parent === null ? {} : { dig: digPartOf(parent, digLevel) }),
    // A stranger's dig names no run; the answer still needs a parent, so it hangs under the mock's first debate. The page never reads it.
    ...(publicParent === undefined ? {} : { dig: digPartOf({ parent_run_id: RUN_SETTLED, places: publicParent.places, mode: publicParent.mode, picks: publicParent.picks } as DraftAskParent, 1) })
  });
  if (publicDig !== undefined) run.publicDig = publicDig;
  // A new question whose answers ask for a thing gets the mock's made-up one as its answer (end-game-seed.ts askedEndGameOf). Sent with
  // no answers (step 1's "Just answer it"), a signed-in person's Start takes those the clarifying call assumes, as the API's does.
  const newQuestion = parent === null && publicParent === undefined;
  const startLines = newQuestion && !sessionOut ? mockStartPurposeLines(ask) : ask.purpose_lines;
  const askedEndGame = newQuestion ? askedEndGameOf(startLines, web) : null;
  if (askedEndGame !== null) Object.assign(run.answer, { end_game_version: "first", end_game: askedEndGame });
  if (publicParent !== undefined && publicDigCheckMode === "NOTHING_NEW" && !/#refuse/iu.test(question)) run.publicNothingNew = { decidedAt: null };
  if (publicParent !== undefined) startPublicCheck(run, publicParent, question, settleAt);
  // Owner review 3 Nov (dig=PAUSE): a new dig reaches the month wall at once; Continue (once pause=CAN_CONTINUE) lets it finish.
  if (parent !== null && digEndMode === "PAUSE") {
    run.monthPaused = true;
    // Paused: it does not finish until Continue (a far, valid time; the state read says RUNNING until then).
    run.settleAt = Date.UTC(2100, 0, 1);
    run.settlesAfterContinue = true;
  }
  join(runRef);
  if (waitsForAis !== undefined) {
    run.waiting = true;
    run.waitsForAis = waitsForAis;
    log(parent === null ? "WAITING_FOR_AIS" : "WAITING_FOR_AIS_DIG", runRef);
    sendJson(req, res, 202, askAccepted(run, true), C.AskAcceptedSchema);
    return;
  }
  log(parent === null ? "QUEUED" : "QUEUED_DIG", runRef);
  sendJson(req, res, 202, askAccepted(run, false), C.AskAcceptedSchema);
}

/**
 * DRAFT (dig-d1 B; live-seed.ts): GET /v1/runs/{id}/progress, a dig's steps and the findings that passed their checks.
 * Only for a dig (a run with a dig link), only while live=ON, never for a dig that failed; else 404, as today's API.
 */
function sendProgress(req: IncomingMessage, res: ServerResponse, run: MockRun, now = Date.now()): void {
  const state = stateOf(run, now);
  const dig = digLinks.some((record) => record.child_run_id === run.runRef);
  // Its run time ends when it settles (or, under dig=FAIL, when it fails); a dig with neither only waits.
  const endsAt = run.settleAt ?? run.failsAt;
  const waiting = state === "WAITING";
  if (liveMode !== "ON" || !dig || state === "FAILED" || (endsAt === undefined && !waiting)) {
    return notFound(req, res, "NOT_FOUND", "No progress read for this run.");
  }
  const settleAt = endsAt ?? now;
  const startedAt = Math.min(run.startedAt ?? settleAt - RUN_SECONDS * 1000, settleAt);
  const body = digProgressAt({ runRef: run.runRef, startedAt, settleAt, web: run.web === "PAID", free: run.web === "FREE", waiting }, now);
  return sendJson(req, res, 200, body, DraftDigProgressSchema);
}

// The private copy's seeded digs, each its own finished dig debate the person can open (private-copy-seed.ts).
for (const [at, runRef] of [COPY_RUNS.first, COPY_RUNS.under, COPY_RUNS.third, COPY_RUNS.stray].entries()) {
  settledRun({ runRef, answerId: randomUUID(), seq: 60 + at, question: "Should cities make public transport free? Dig: night buses.",
    askedAt: Date.parse("2026-12-04T08:00:00.000Z"), settleAt: Date.parse("2026-12-04T08:20:00.000Z"), storyReadyAt: 0, web: "PAID",
    dig: digPartOf({ parent_run_id: RUN_SETTLED, places: ["path:p-service"], mode: "quick" } as DraftAskParent, 1) });
}

// ---------------------------------------------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------------------------------------------

function mockState() {
  const now = Date.now();
  return {
    room: roomMode,
    ask: askMode,
    onecompany: oneCompanyMode,
    samecompany: sameCompanyMode,
    unchecked: uncheckedMode,
    mixed: mixedMode,
    plan: planMode,
    brief: digBriefScene,
    usage: usageMode,
    withdrawn_at: withdrawnAt === null ? null : iso(withdrawnAt),
    pause: pauseMode,
    dig: digEndMode,
    live: liveMode,
    climb: climbPlayedAt === null ? "SEED" : "PLAY",
    climb_played_at: climbPlayedAt === null ? null : iso(climbPlayedAt),
    public: publicMode,
    public_state: publicState,
    publish: publishOutcome,
    publish_delay_seconds: publishDelaySeconds,
    delete: deletions.mode(),
    public_dig_share: publicDigShareMode,
    public_dig_check: publicDigCheckMode,
    dig_stale: digStaleScene,
    dig_stale_at: digStaleAt,
    report: reportMode,
    session: sessionOut ? "OUT" : "IN",
    buyer: buyerMode,
    ...passkeyScenes(),
    free_notices: freeNotices,
    // V4 start step, Task 80: the calls before Start so far (a replayed reading counts none), what they add to the usage read,
    // the room scene and the settings version the room names now.
    start_step: { ...startStepCounters(), ...mockWritten(), used_percent: startStepUsedPercent(), room_scene: startRoomScene(), settings_version: startSettingsVersion(now) },
    // V4 start step, Task 80b: the saved-question calls so far (first saves, later saves, Pick ups, Deletes), how many are kept, the scene.
    savedQuestions: { ...savedQuestionCounters(), kept: savedQuestionsKept(), scene: savedQuestionsScene() },
    // Upvotes (public-votes.ts): the casts, withdrawals and own-vote reads so far, and how many pages the mock's person upvotes now.
    public_votes: publicVoteCounters(),
    dig_check: digCheckMock.state(),
    private_copy: privateCopyMock.state(),
    edited: editedMode,
    ask_effective: effectiveAskMode(),
    now: iso(now),
    reading_level: readingLevel,
    reserve: roomMode === "BLOCKED" ? "BLOCKED" : anyInvestigationOpen() ? "KEPT" : null,
    draft_fields_sent: {
      answer: draftServed(C.AnswerSchema, runs.get(RUN_SETTLED)!.answer, stripAnswer),
      room: draftServed(C.AskRoomResponseSchema, roomRead(roomMode, now), stripRoom),
      run: draftServed(C.RunProjectionSchema, runProjection(runs.get(RUN_PAUSED)!, now), stripRun),
      usage: draftServed(C.BillingUsageResponseSchema, billingUsage(now, planMode, "BORROWED"), stripUsage),
      answer_index: draftServed(C.AnswerIndexSchema, answerIndex(50, 0, now), stripAnswerIndex)
    },
    investigations: [...investigations.values()].map(investigationBody),
    dig_links: digLinks.map((record) => ({ ...record })),
    runs: [...runs.values()].sort((left, right) => left.seq - right.seq).map((run) => ({
      run_ref: run.runRef,
      question_line: run.question,
      state: stateOf(run, now),
      answer_id: run.answerId ?? null,
      story: run.answerId === undefined || stateOf(run, now) !== "SETTLED" ? null : storyStatusOf(run, now),
      settles_at: run.settleAt === undefined ? null : iso(run.settleAt),
      story_ready_at: run.storyReadyAt === undefined ? null : iso(run.storyReadyAt),
      web: run.web ?? null,
      month_paused: run.monthPaused === true
    }))
  };
}

function positiveInt(raw: string | null, fallback: number): number | null {
  if (raw === null) return fallback;
  return /^\d{1,4}$/u.test(raw) ? Number(raw) : null;
}

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const method = (req.method ?? "GET").toUpperCase();
  const url = new URL(req.url ?? "/", `http://${HOST}:${PORT}`);
  let parts = url.pathname.split("/").filter((part) => part.length > 0).map((part) => decodeURIComponent(part));
  // /__mock/draft/<a /v1 path>: the same reply with every DRAFT field in it, checked against the draft schemas only.
  const draftView = parts[0] === "__mock" && parts[1] === "draft" && parts[2] === "v1";
  if (draftView) parts = parts.slice(2);
  const path = `/${parts.join("/")}`;
  const isGet = method === "GET" || method === "HEAD";

  /** Sends a body that may carry draft fields: whole on the draft view, else as the contract accepts it today. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sendDraftable = (full: any, schema: any, strip: (body: any) => any, draftProblems: (body: any) => string[]) => {
    if (!draftView) return sendJson(req, res, 200, contractOrDraft(schema, full, strip).body, schema);
    const problems = draftProblems(full);
    if (problems.length === 0) return sendJson(req, res, 200, full);
    process.stderr.write(`[mock] DRAFT BODY FAILED ITS DRAFT SCHEMA for ${method} ${path}: ${problems.join("; ")}\n`);
    return sendJson(req, res, 500, { error: "MOCK_RESPONSE_INVALID", message: "The mock built a draft body that fails its draft schema; see the mock's log." });
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const issuesOf = (schema: any) => (body: unknown) => {
    const result = schema.safeParse(body);
    return result.success ? [] : [JSON.stringify(result.error.issues)];
  };

  // ---- mock controls (not part of the real API) ----
  if (parts[0] === "__mock") {
    if (parts[1] === "state" && isGet) return sendJson(req, res, 200, mockState());
    if (parts[1] === "live-line" && isGet) {
      const stands = controlLiveLine(liveLine, url.searchParams);
      return stands === null ? sendJson(req, res, 400, { error: "MOCK_SETTING_INVALID", message: "Use mode=ON|OVER|OLD|DOWN|HELD, spread=<ms>, change=PAGE|CARDS|DEBATE|LIST with ref=, drop=ALL." })
        : sendJson(req, res, 200, stands);
    }
    // Decision 33: a passkey cannot be pressed on the mock, so this does what the panel's Confirm would: /__mock/review?ref=<public ref>&step=HIDE|REMOVE_DIG|CORRECT|REPUBLISH[&pointer=/question&text=...]
    if (parts[1] === "review") {
      const ref = url.searchParams.get("ref") ?? PUBLIC_REF;
      const row = mockReview.get(ref) ?? { hidden: false, removed: false, corrected: new Map<string, string>(), log: [] };
      mockReview.set(ref, row);
      const refused = mockReviewStep(row, url.searchParams.get("step") ?? "HIDE", url.searchParams.get("pointer") ?? "/story_short/summary", url.searchParams.get("text") ?? "A corrected text.");
      return sendJson(req, res, refused === null ? 200 : 409, { refused, hidden: row.hidden, revision: row.log.length });
    }
    if (parts[1] === "set" && (isGet || method === "POST")) {
      try {
        const room = url.searchParams.get("room");
        const ask = url.searchParams.get("ask");
        const plan = url.searchParams.get("plan");
        const usage = url.searchParams.get("usage");
        const pause = url.searchParams.get("pause");
        const expectedSetting = url.searchParams.get("expected");
        if (expectedSetting !== null) expectedMode = choice("expected", expectedSetting, EXPECTED_MODES, expectedMode);
        const publicSetting = url.searchParams.get("public");
        const publicStateSetting = url.searchParams.get("publicstate");
        const publishSetting = url.searchParams.get("publish");
        const publishDelaySetting = url.searchParams.get("publishdelay");
        const reportSetting = url.searchParams.get("report");
        const digSetting = url.searchParams.get("dig");
        const liveSetting = url.searchParams.get("live");
        if (liveSetting !== null) liveMode = choice("live", liveSetting, LIVE_MODES, liveMode);
        // Setting climb=PLAY again plays the climb again from now, so a click-test can be repeated.
        const climbSetting = url.searchParams.get("climb");
        if (climbSetting !== null) climbPlayedAt = choice("climb", climbSetting, CLIMB_MODES, "SEED") === "PLAY" ? Date.now() : null;
        // V4 start step, Task 80: the room scene (start-step.ts); setting it again starts it afresh (its reads and its 30 s).
        const roomSceneSetting = url.searchParams.get("roomscene");
        if (roomSceneSetting !== null) setStartRoomScene(choice("roomscene", roomSceneSetting, START_ROOM_SCENES, startRoomScene()));
        // V4 start step, Task 80b: the questions not started yet (saved-questions.ts); saved=PICKUP again puts the #pickup scene back as it was.
        const savedSetting = url.searchParams.get("saved");
        if (savedSetting !== null) setSavedQuestionsScene(choice("saved", savedSetting, MOCK_SAVED_SWITCH, savedQuestionsScene()));
        if (reportSetting !== null) reportMode = choice("report", reportSetting, REPORT_MODES, reportMode);
        if (digSetting !== null) digEndMode = choice("dig", digSetting, DIG_END_MODES, digEndMode);
        if (room !== null) roomMode = choice("room", room, ROOM_MODES, roomMode);
        if (ask !== null) askMode = choice("ask", ask, ASK_MODES, askMode);
        const briefSetting = url.searchParams.get("brief");
        // beforestart=FORGET: as ten minutes later, when nothing asked before Start is remembered.
        if (url.searchParams.get("beforestart") === "FORGET") forgetBeforeStart();
        if (briefSetting !== null) digBriefScene = choice("brief", briefSetting, DIG_BRIEF_SCENES, digBriefScene);
        if (plan !== null) planMode = choice("plan", plan, PLAN_MODES, planMode);
        if (usage !== null) usageMode = choice("usage", usage, USAGE_MODES, usageMode);
        const buyerSetting = url.searchParams.get("buyer");
        if (buyerSetting !== null) buyerMode = choice("buyer", buyerSetting, BUYER_MODES, buyerMode);
        // The withdrawal can be clicked again: subscription=RESET puts the Plus subscription back inside its 14 days.
        if (url.searchParams.get("subscription") === "RESET") withdrawnAt = null;
        // V4 start step, Task 57g: Continue can be clicked again: failed=RESET puts the failed questions 4444 and 4500…45 back as seeded (failed, continuable).
        // Task 57i: and the seven failed digs (two of them continuable).
        const failedSetting = url.searchParams.get("failed");
        if (failedSetting !== null && choice("failed", failedSetting, ["RESET"] as const, "RESET") === "RESET") {
          seedFailed();
          seedFailedSome();
          seedFailedDigs();
          // Task 57j: and the question an update set aside that can continue (4600…46).
          seedFailedSetAside();
          // Task 57m: and the question that keeps failing after two continues (4700…47).
          seedFailedKeepsFailing();
        }
        if (publicSetting !== null) publicMode = choice("public", publicSetting, PUBLIC_MODES, publicMode);
        if (publicStateSetting !== null) publicState = choice("publicstate", publicStateSetting, PUBLIC_STATES, publicState);
        const refusalSetting = url.searchParams.get("refusal");
        if (refusalSetting !== null) refusalMode = choice("refusal", refusalSetting, REFUSAL_MODES, refusalMode);
        const keptOffSetting = url.searchParams.get("keptoff");
        if (keptOffSetting !== null) keptOffMode = choice("keptoff", keptOffSetting, KEPT_OFF_MODES, keptOffMode);
        const reservationSetting = url.searchParams.get("reservation");
        if (reservationSetting !== null) reservationMode = choice("reservation", reservationSetting, ON_OFF, reservationMode);
        const keptOffReportSetting = url.searchParams.get("keptoffreport");
        if (keptOffReportSetting !== null) keptOffReportMode = choice("keptoffreport", keptOffReportSetting, ON_OFF, keptOffReportMode);
        // Migration 0250: the dig check's scene (set again, it starts afresh), the answer a version sent gets, and the edited marks.
        const digCheckSetting = url.searchParams.get("digcheck");
        if (digCheckSetting !== null) digCheckMock.setScene(choice("digcheck", digCheckSetting, DIG_CHECK_SCENES, "REFUSED"));
        const digCheckSendSetting = url.searchParams.get("digchecksend");
        if (digCheckSendSetting !== null) digCheckMock.setSend(choice("digchecksend", digCheckSendSetting, DIG_CHECK_SENDS, "ACCEPT"));
        // The private copy's scene (set again, it starts afresh) and what a kept-private Start gets.
        const privateCopySetting = url.searchParams.get("privatecopy");
        if (privateCopySetting !== null) privateCopyMock.setScene(choice("privatecopy", privateCopySetting, PRIVATE_COPY_SCENES, "OFF"));
        const privateCopyStartSetting = url.searchParams.get("privatecopystart");
        if (privateCopyStartSetting !== null) privateCopyMock.setStart(choice("privatecopystart", privateCopyStartSetting, PRIVATE_COPY_STARTS, "ACCEPT"));
        const privateCopyListSetting = url.searchParams.get("privatecopylist");
        if (privateCopyListSetting !== null) privateCopyMock.setList(choice("privatecopylist", privateCopyListSetting, PRIVATE_COPY_LISTS, "AUTO"));
        const editedSetting = url.searchParams.get("edited");
        if (editedSetting !== null) editedMode = choice("edited", editedSetting, ON_OFF, editedMode);
        if (publishSetting === "RESET") {
          publishedRuns.clear();
          reviewAsked.clear();
          removalNoticeWaiting = false;
        } else if (publishSetting !== null) publishOutcome = choice("publish", publishSetting, PUBLISH_OUTCOMES, publishOutcome);
        const deleteSetting = url.searchParams.get("delete");
        if (deleteSetting !== null) deletions.set(choice("delete", deleteSetting, DELETE_MODES, "DONE"));
        if (publishDelaySetting !== null) {
          const seconds = Number(publishDelaySetting);
          if (!Number.isInteger(seconds) || seconds < 0 || seconds > 600) throw new Error(`publishdelay=${publishDelaySetting}`);
          publishDelaySeconds = seconds;
        }
        const publicPageSetting = url.searchParams.get("publicpage");
        if (publicPageSetting !== null) publicPage = choice("publicpage", publicPageSetting, PUBLIC_PAGES, publicPage);
        const oneCompanySetting = url.searchParams.get("onecompany");
        if (oneCompanySetting !== null) oneCompanyMode = choice("onecompany", oneCompanySetting, ONE_COMPANY_MODES, oneCompanyMode);
        const sameCompanySetting = url.searchParams.get("samecompany");
        if (sameCompanySetting !== null) sameCompanyMode = choice("samecompany", sameCompanySetting, SAME_COMPANY_MODES, sameCompanyMode);
        const aisSetting = url.searchParams.get("ais");
        if (aisSetting !== null && choice("ais", aisSetting, ["BACK"] as const, "BACK") === "BACK") aisBack();
        const uncheckedSetting = url.searchParams.get("unchecked");
        if (uncheckedSetting !== null) uncheckedMode = choice("unchecked", uncheckedSetting, UNCHECKED_MODES, uncheckedMode);
        const mixedSetting = url.searchParams.get("mixed");
        if (mixedSetting !== null) mixedMode = choice("mixed", mixedSetting, MIXED_MODES, mixedMode);
        const publicCardsSetting = url.searchParams.get("publiccards");
        if (publicCardsSetting !== null) publicCardsMode = choice("publiccards", publicCardsSetting, PUBLIC_CARDS_MODES, publicCardsMode);
        if (publicCardsSetting !== null) withMoreObjections();
        const publicDigCheckSetting = url.searchParams.get("publicdigcheck");
        if (publicDigCheckSetting !== null) publicDigCheckMode = choice("publicdigcheck", publicDigCheckSetting, PUBLIC_DIG_CHECK_MODES, publicDigCheckMode);
        const digStaleAtSetting = url.searchParams.get("digstaleat");
        if (digStaleAtSetting !== null) digStaleAt = choice("digstaleat", digStaleAtSetting, DIG_STALE_AT, digStaleAt);
        const digStaleSetting = url.searchParams.get("digstale");
        if (digStaleSetting !== null) {
          digStaleScene = choice("digstale", digStaleSetting, DIG_STALE_SCENES, digStaleScene);
          resetStalePages();
        }
        const publicDigShareSetting = url.searchParams.get("publicdigshare");
        if (publicDigShareSetting !== null) {
          publicDigShareMode = choice("publicdigshare", publicDigShareSetting, PUBLIC_DIG_SHARE_MODES, publicDigShareMode);
        }
        // A new passkey "added from another device" for every session, and the account's emailed codes (passkey-after-sign-in.ts).
        const newPasskeySetting = url.searchParams.get("newpasskey");
        if (newPasskeySetting !== null) setNewPasskeyScene(choice("newpasskey", newPasskeySetting, NEW_PASSKEY_SCENES, "NONE"));
        const emailCodesSetting = url.searchParams.get("emailcodes");
        if (emailCodesSetting !== null) setEmailCodes(choice("emailcodes", emailCodesSetting, EMAIL_CODES_STATES, "ON"));
        const rightNowSetting = url.searchParams.get("rightnow");
        if (rightNowSetting !== null) setRightNowScene(choice("rightnow", rightNowSetting, RIGHT_NOW_SCENES, "LINE"));
        const recoveryCodesSetting = url.searchParams.get("codes");
        if (recoveryCodesSetting !== null) setRecoveryCodes(choice("codes", recoveryCodesSetting, RECOVERY_CODES_STATES, "SOME"));
        const sessionSetting = url.searchParams.get("session");
        if (sessionSetting !== null) sessionOut = choice("session", sessionSetting, ["IN", "OUT"] as const, sessionOut ? "OUT" : "IN") === "OUT";
        if (pause !== null) {
          pauseMode = choice("pause", pause, PAUSE_MODES, pauseMode);
          // Setting the pause again pauses the seeded debate again (after a Continue), so a click-test can be repeated.
          runs.get(RUN_PAUSED)!.monthPaused = true;
        }
      } catch (failure) {
        // The detail goes to the mock's log, never into the reply (CodeQL js/stack-trace-exposure, PR #224).
        process.stderr.write(`[mock] setting refused: ${failure instanceof Error ? failure.message : String(failure)}\n`);
        return sendJson(req, res, 400, { error: "MOCK_SETTING_INVALID", message: "Unknown value for room, ask, ais, brief, beforestart, plan, usage, buyer, pause, expected, report, dig, live, climb, public, publicstate, publicpage, publiccards, publicdigcheck, publicdigshare, digstale, digstaleat, onecompany, samecompany, unchecked, mixed, publish, publishdelay, refusal, keptoff, reservation, keptoffreport, digcheck, digchecksend, privatecopy, privatecopystart, privatecopylist, edited, roomscene, saved, failed, session, newpasskey, emailcodes, rightnow, codes or delete; see the mock's log." });
      }
      return sendJson(req, res, 200, mockState());
    }
    if (parts[1] === "sign-in" && isGet) {
      markSignedIn();
      return sendJson(req, res, 200, { signed_in: true, next: "/debates" }, undefined, { "set-cookie": sessionCookies() });
    }
    if (parts[1] === "sign-out" && isGet) {
      return sendJson(req, res, 200, { signed_in: false }, undefined, { "set-cookie": clearedSessionCookies() });
    }
    return notFound(req, res, "MOCK_CONTROL_NOT_FOUND", "Known: /__mock/state, /__mock/set?room=&ask=&ais=&brief=&beforestart=&plan=&usage=&buyer=&pause=&expected=&report=&dig=&public=&publicstate=&publicpage=&publiccards=&publicdigcheck=&publicdigshare=&digstale=&digstaleat=&onecompany=&samecompany=&unchecked=&mixed=&publish=&publishdelay=&delete=&refusal=&keptoff=&reservation=&keptoffreport=&digcheck=&digchecksend=&privatecopy=&privatecopystart=&privatecopylist=&edited=&live=&climb=&roomscene=&saved=&session=&newpasskey=&emailcodes=&rightnow=&codes=&failed=RESET&subscription=RESET, /__mock/draft/v1/..., /__mock/live-line?mode=&spread=&change=&ref=&drop=ALL, /__mock/sign-in, /__mock/sign-out");
  }

  // ---- the website edge's readiness probe (server.mjs /readyz forwards to <API>/readyz) ----
  if (path === "/readyz" && isGet) return sendJson(req, res, 200, { ready: true, releaseKey: null, reasons: [] });

  if (parts[0] !== "v1") return notFound(req, res, "NOT_FOUND", `The mock serves /v1/... only (got ${path}).`);

  // ---- the live line ----
  if (isGet) {
    const lineAnswer = liveLine.answer({ path, query: url.searchParams, lastEventId: typeof req.headers["last-event-id"] === "string" ? req.headers["last-event-id"] : null,
      signedIn: !sessionOut });
    if (lineAnswer !== null) {
      logRequest(method, req.url ?? "", lineAnswer.status, lineAnswer.open === undefined ? "" : "(live line open)");
      return sendLiveLine(req, res, lineAnswer);
    }
  }

  // ---- session, gates, public reads ----
  // Decision 13: `session=OUT` shows a public page as a stranger sees it (a sign-in link in place of each press).
  if (path === "/v1/session" && isGet && sessionOut) return sendJson(req, res, 401, { error: "SESSION_REQUIRED" });
  // V4 screen review (wait-f1): with `session=OUT` the asker's own debates are refused as an ended sign-in is (401
  // SESSION_REQUIRED), so a page opened while signed in shows "Please sign in again to see your question." on its next read.
  if (sessionOut && isGet && (parts[1] === "runs" || parts[1] === "answers")) return sendJson(req, res, 401, { error: "SESSION_REQUIRED" });
  // A stranger has no quota and no account: the room and usage reads and the account reads are signed-in only in the
  // real API (auth "user"), so the ask page shows no "% of your quota used" and no share line to someone signed out.
  if (sessionOut && isGet && (path === "/v1/asks/room" || path === "/v1/billing/usage" || parts[1] === "account")) {
    return sendJson(req, res, 401, { error: "SESSION_REQUIRED" });
  }
  // The same for Settings' subscription and invoice reads and the withdrawal (auth "user" in the real API too): a stranger
  // has no subscription to read or withdraw.
  if (sessionOut && (path === "/v1/billing/invoices" || path === "/v1/billing/subscription" || path === "/v1/billing/subscription/withdraw")) {
    return sendJson(req, res, 401, { error: "SESSION_REQUIRED" });
  }
  if (path === "/v1/session" && isGet) return sendJson(req, res, 200, SESSION, C.SessionSchema);
  // ask-d6 A: the V4 header's round account button shows the address's first letter (refused as the session is, signed out).
  // The removal notice a press's end-of-debate check left (publish=REMOVED): true once, then false, as the API's take.
  if (path === "/v1/account/removal-notice/take" && method === "POST") {
    if (sessionOut) return sendJson(req, res, 401, { error: "SESSION_REQUIRED" });
    const notice = removalNoticeWaiting;
    removalNoticeWaiting = false;
    return sendJson(req, res, 200, { notice }, C.RemovalNoticeTakeSchema);
  }
  if (path === "/v1/account/email" && isGet) {
    return sessionOut ? sendJson(req, res, 401, { error: "SESSION_REQUIRED" }) : sendJson(req, res, 200, ACCOUNT_EMAIL, C.AccountEmailSchema);
  }
  if (path === "/v1/auth/age-confirmation" && isGet) return sendJson(req, res, 200, { status: "confirmed" }, C.AgeConfirmationStatusSchema);
  if (path === "/v1/account/sensitive-data-consent" && (isGet || method === "POST")) {
    return sendJson(req, res, 200, { status: "given" }, C.SensitiveDataConsentStatusSchema);
  }
  // Settings' "Help us improve" (0235): offered and shown here, on until turned off. The checkout page's plain line asks it too.
  if (path === "/v1/account/help-improve" && isGet) {
    if (sessionOut) return sendJson(req, res, 401, { error: "SESSION_REQUIRED" });
    return sendJson(req, res, 200, improveSetting(), C.ImproveSettingSchema);
  }
  if ((path === "/v1/account/help-improve/off" || path === "/v1/account/help-improve/on") && method === "POST") {
    if (sessionOut) return sendJson(req, res, 401, { error: "SESSION_REQUIRED" });
    improveOffSince = path.endsWith("/off") ? (improveOffSince ?? new Date().toISOString()) : null;
    return sendJson(req, res, 200, improveSetting(), C.ImproveSettingSchema);
  }
  if (path === "/v1/account/legal-status" && isGet) return sendJson(req, res, 200, { must_accept: [] }, C.LegalStatusResponseSchema);
  if (path === "/v1/account/legal-accept" && method === "POST") return sendEmpty(req, res, 204);
  if (path === "/v1/account/moderation-statements" && isGet) {
    return sessionOut ? sendJson(req, res, 401, { error: "SESSION_REQUIRED" }) : sendJson(req, res, 200, MODERATION_STATEMENTS, C.ModerationStatementsSchema);
  }
  // ---- the account memory of migration 0131 ----
  if (path === "/v1/account/reading-level" && isGet) return sendJson(req, res, 200, { reading_level: readingLevel }, C.ReadingLevelStateSchema);
  if (path === "/v1/account/reading-level" && method === "POST") {
    const body = C.ReadingLevelSaveRequestSchema.safeParse(await readJsonBody(req).catch(() => undefined));
    if (!body.success) return sendJson(req, res, 400, { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    readingLevel = body.data.reading_level;
    return sendJson(req, res, 200, { reading_level: readingLevel }, C.ReadingLevelStateSchema);
  }
  // V4 start step, Task 80b (saved-questions.ts): the questions not started yet, the five routes of the API; a stranger has none (401).
  if (path.startsWith("/v1/account/saved-questions")) {
    if (sessionOut) return sendJson(req, res, 401, { error: "SESSION_REQUIRED" });
    if (await routeSavedQuestions(req, res, path, method, { plan: planMode })) return;
  }
  // Upvotes (public-votes.ts): which of the asked public debates the mock's person upvotes. A stranger's 401 is the account guard's, above.
  if (path === "/v1/account/public-debate-votes" && isGet) {
    if (await routePublicVotes(req, res, path, "GET", { isPublic: isPublicNow, refs: url.searchParams.getAll("refs") })) return;
  }
  // The person's private copy (private-copy-seed.ts): the offer, their copy's page and debate, its Delete (a DELETE_PRIVATE_DEBATE grant for
  // the copy's `delete_target`) and a dig's Try again. A stranger's 401 is the account guard's, above, for a read, and here for a press.
  if (parts[1] === "account" && (parts[2] === "private-copies" || parts[2] === "private-copy-offer")) {
    if (sessionOut) return sendJson(req, res, 401, { error: "SESSION_REQUIRED" });
    const body = method === "DELETE" ? await readJsonBody(req).catch(() => null) : null;
    const answer = privateCopyMock.route(method, parts.slice(2), body, (token, target) => takeGrant(token, "DELETE_PRIVATE_DEBATE", target));
    // `onecompany=ALL`: the copy's debate read says one company too, as the public read does.
    const copyRead = answer !== null && answer.status === 200 && parts[2] === "private-copies" && parts[4] === "debate" ? answer.body as { debate: Record<string, unknown> } : null;
    // Where a dig on an open point of the copy starts, only for a page that says it knows such points, as the API does.
    const copyShown = copyRead === null || url.searchParams.get(C.READS_OPEN_POINTS_QUERY) === "1" ? copyRead?.debate : withoutPlaces(copyRead.debate);
    const copyDebate = copyRead === null ? null : { ...copyRead, debate: { ...copyShown,
      ...(everyDebateOneCompany() ? { one_company: true } : {}), ...(everyDebateOneCompany() || mixedMode === "REVERSE" ? mixedPagePart(copyRead.debate) : {}) } };
    if (answer !== null) return sendJson(req, res, answer.status, copyDebate ?? answer.body, answer.schema === undefined ? undefined : C[answer.schema]);
  }
  // Whether a public page is the mock's person's own: with `/__mock/set?publicstate=PUBLISHED` (and `publicpage` FIRST, the default) the first
  // public page is theirs, published from RUN_PUBLIC_OWN; every other page (another person's, one that does not exist, a malformed
  // reference), and every page with any other setting, is not theirs, and says so the same way. A stranger's 401 is the account guard's, above.
  if (parts[1] === "account" && parts[2] === "own-public-debates" && parts.length === 4 && isGet) {
    const ref = parts[3] ?? "";
    const own = publicState === "PUBLISHED" && publicPage === "FIRST" && ref === PUBLIC_REF && isPublicNow(ref) ? RUN_PUBLIC_OWN : null;
    // Migration 0206: with `keptoffreport=ON`, the person's own newest report on this page, numbered after those it shows, was kept off it.
    const shown = publicDebates.get(ref)?.reports?.length ?? 0;
    const reason = reasonOfMode(refusalMode);
    const keptOff = keptOffReportMode === "ON" && publicDebates.has(ref)
      ? { kept_off_reports: [reason === undefined ? { report_version: shown + 1 } : { report_version: shown + 1, refusal: reason }] } : {};
    return sendJson(req, res, 200, { run_id: own, ...keptOff }, C.OwnPublicDebateSchema);
  }
  // Signing in on a second device, the emailed codes, adding a passkey there and a new passkey's wait
  // (passkey-after-sign-in.ts). A completed sign-in ends `session=OUT`. Sessions are told apart by their session cookie.
  {
    const route = `${method} ${path}`;
    const body = passkeyRouteReadsBody(route) ? await readJsonBody(req).catch(() => null) : null;
    const send = (status: number, value: unknown, schema?: string, headers?: Record<string, string | string[]>) => status === 204
      ? sendEmpty(req, res, 204, headers)
      : sendJson(req, res, status, value, schema === undefined ? undefined : C[schema], headers);
    if (routePasskeyAfterSignIn(route, body, send, () => { sessionOut = false; return { cookies: sessionCookies(), session: SESSION }; }, sessionOf(req.headers.cookie))) return;
  }
  if (path === "/v1/auth/logout" && method === "POST") return sendEmpty(req, res, 204, { "set-cookie": clearedSessionCookies() });
  if (path === "/v1/geo/availability" && isGet) {
    return sendJson(req, res, 200, { signup: true, pay: true, service: true }, C.GeoAvailabilityResponseSchema);
  }
  if (path === "/v1/public/ai-providers" && isGet) {
    return sendJson(req, res, 200, { companies: ["anthropic", "openai", "xai"] }, C.PublicAiProvidersResponseSchema);
  }
  // Upvotes (public-votes.ts): the list of public debates, one row per seeded page that is public now, each with its count.
  if (path === "/v1/public/debates" && isGet) {
    const limit = positiveInt(url.searchParams.get("limit"), 50);
    const offset = positiveInt(url.searchParams.get("offset"), 0);
    // The Debates library's languages (design of 11 Dec 2026): `languages=ro,de`, the API's rule (one to twelve codes, each a
    // language's first part or `und`).
    const asked = url.searchParams.get("languages");
    const languages = asked === null ? undefined : [...new Set(asked.split(","))];
    if (limit === null || limit < 1 || limit > 100 || offset === null
      || (languages !== undefined && !C.PublicDebateLanguagesSchema.safeParse(languages).success)) {
      return sendJson(req, res, 400, { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    }
    return sendJson(req, res, 200, publicList([...publicDebates.values()].map(mockReviewed), isPublicNow, limit, offset, languages), C.PublicDebateListSchema);
  }
  // The Team page's own reads (staff-seed.ts): the Owner's enrollment, the key check, the members, the audit and the Owner's groups.
  if (parts[0] === "v1" && routeStaff(req, parts.slice(1), method, (status, body, schema, headers) => sendJson(req, res, status, body, schema === undefined ? undefined : C[schema], headers))) return;
  // Decision 33: the private team panel's reads and steps. The passkey is the mock's usual pretend one.
  if (parts[1] === "admin" && parts[2] === "public-review") {
    if (parts.length === 3 && isGet) {
      return sendJson(req, res, 200, { hidden: [...mockReview.entries()].filter(([, row]) => row.hidden).map(([publication_ref, row]) => ({ publication_ref, hidden_at: row.log.at(-1)!.at })),
        log: [...mockReview.entries()].flatMap(([publication_ref, row]) => row.log.map((entry) => ({ ...entry, publication_ref }))).slice(-100) }, C.PublicReviewListSchema);
    }
    const ref = parts[3]!;
    const debate = publicDebates.get(ref);
    if (debate === undefined) return sendJson(req, res, 404, { error: "PUBLIC_REVIEW_NOT_PUBLIC" });
    const row = mockReview.get(ref) ?? { hidden: false, removed: false, corrected: new Map<string, string>(), log: [] };
    mockReview.set(ref, row);
    if (parts.length === 4 && isGet) return sendJson(req, res, 200, mockReviewPage(ref, debate, row), C.PublicReviewPageSchema);
    if (parts.length === 5 && method === "POST") {
      const body = await readJsonBody(req) as { step?: string; pointer?: string; text?: string; expected_revision?: number };
      if (body.expected_revision !== row.log.length) return sendJson(req, res, 409, { error: "PUBLIC_REVIEW_STALE" });
      const refused = mockReviewStep(row, parts[4] === "hide" ? "HIDE" : body.step!, body.pointer, body.text);
      if (refused !== null) return sendJson(req, res, 409, { error: refused });
      return sendJson(req, res, 200, { operation_id: crypto.randomUUID(), outcome: "COMPLETED", recorded_at: iso(Date.now()) }, C.SecurityReceiptSchema);
    }
  }
  // Upvotes (public-votes.ts): the mock person's own vote on a public debate, and taking it back. A stranger has none (401), as the API's session check says first.
  if (parts[1] === "public" && parts[2] === "debates" && parts.length === 5 && parts[4] === "vote" && (method === "PUT" || method === "DELETE")) {
    if (sessionOut) return sendJson(req, res, 401, { error: "SESSION_REQUIRED" });
    if (await routePublicVotes(req, res, path, method, { isPublic: isPublicNow, refs: [] })) return;
  }
  // Decision 35: Report. The word "hide" in the claim hides (the mock's pretend check), "#person" goes to a person, anything else is not found. The queue is the team panel's.
  if (parts[1] === "public" && parts[2] === "debates" && parts.length === 5 && parts[4] === "flag" && method === "POST") {
    const body = C.PublicFlagRequestSchema.safeParse(await readJsonBody(req).catch(() => undefined));
    if (!body.success) return sendJson(req, res, 400, { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    const ref = parts[3]!;
    if (!publicDebates.has(ref)) return sendJson(req, res, 200, { state: "NOT_FOUND" }, C.PublicFlagAnswerSchema);
    // The body carries the good-faith statement (D5): a press without it fails the schema above, as the API's does.
    const state = mockFlagStateOf(body.data.claim);
    mockFlags.push({ flag_id: crypto.randomUUID(), publication_ref: ref, reporter: "Quiet Heron", state: state === "HIDDEN" ? "HIDDEN" : state === "NOT_FOUND" ? "NOT_FOUND" : "QUEUED", verdict: state === "HIDDEN" ? "AGREE" : state === "NOT_FOUND" ? "NOT_FOUND" : null,
      reason: state === "HIDDEN" ? "CONTENT" : null, created_at: new Date().toISOString(), judged_at: null, dismissed_at: null, where: body.data.where, claim: body.data.claim, debate_hidden: state === "HIDDEN", outcome: null });
    if (state === "HIDDEN") {
      const row = mockReview.get(ref) ?? { hidden: false, removed: false, corrected: new Map<string, string>(), log: [] };
      mockReview.set(ref, row);
      mockReviewStep(row, "HIDE");
    }
    return sendJson(req, res, 200, { state }, C.PublicFlagAnswerSchema);
  }
  if (parts[1] === "admin" && parts[2] === "public-reports") {
    if (parts.length === 3 && isGet) return sendJson(req, res, 200, { reports: mockFlags }, C.PublicFlagQueueSchema);
  }
  // Decision 13: a public debate, with what contributions changed since its snapshot; a report on it, while nothing is ongoing.
  if (parts[1] === "public" && parts[2] === "debates" && parts.length === 4 && isGet) {
    const debate = publicDebates.get(parts[3]!);
    if (debate === undefined) return sendJson(req, res, 404, { error: "DEBATE_NOT_FOUND", message: "DEBATE_NOT_FOUND" });
    // Decision 33: hidden under review, the plain line. The mock's own switch below hides, corrects and puts back.
    if (mockReview.get(parts[3]!)?.hidden === true || staleHidden.has(parts[3]!)) return sendJson(req, res, 410, { error: "DEBATE_UNDER_REVIEW" });
    // The page's upvote count (owner, 30 Nov 2026), added at each read as the API's read route adds it; never in the seeded page itself.
    const reviewed = mockReviewed(debate);
    // Migration 0206: with `reservation=ON` every report the page shows says its last check left a reservation, as the API reads it from the report's row.
    const query = new URL(req.url ?? "/", "http://mock").searchParams;
    const readsPoints = query.get(C.READS_OPEN_POINTS_QUERY) === "1";
    const page = { ...reviewed, vote_count: voteCountOf(parts[3]!), ...(everyDebateOneCompany() ? { one_company: true } : {}),
      ...(reservationMode === "ON" && Array.isArray(reviewed.reports) ? { reports: reviewed.reports.map((report: object) => ({ ...report, state: "READY_WITH_RESERVATION" })) } : {}),
      ...mockEditedPart(reviewed) };
    // Where a dig on an open point starts, only for a page that says it knows such points, as the API does.
    if (readsPoints) Object.assign(page, publicPageWithPlaces(page));
    // Which cards are being dug, and that they may be linked, only for a page that says it reads them, as the API does.
    if (query.get(C.READS_CARDS_QUERY) === "1") {
      Object.assign(page, { held_cards: heldPublicCards(debate, readsPoints) }, publicCardsMode === "NO_LINK" ? {} : { cards_link: true });
    }
    const liveToken = liveLine.publicToken(parts[3]!);
    if (liveToken !== null) res.setHeader(LIVE_LINE_TOKEN_HEADER, liveToken);
    // Owner screen review (public-d2 A): the draft view adds each path's own suggestions (DRAFT field `dig_suggestions`, not in the contract yet).
    if (draftView && debate.public_ref === PUBLIC_REF) return sendJson(req, res, 200, { ...page, dig_suggestions: PUBLIC_DIG_SUGGESTIONS });
    if (readsPoints) return sendJson(req, res, 200, page, C.PublicDebatePageSchema);
    return sendJson(req, res, 200, page, C.PublicDebateSchema);
  }
  if (parts[1] === "public" && parts[2] === "debates" && parts.length === 5 && parts[4] === "report" && method === "POST") {
    const debate = publicDebates.get(parts[3]!);
    if (debate === undefined) return sendJson(req, res, 404, { error: "DEBATE_NOT_FOUND" });
    const refuse = (error: string) => sendJson(req, res, 409, { error, message: error }, C.PublicDebateRefusedSchema);
    if (roomMode === "FULL" || roomMode === "BLOCKED" || roomMode === "WAIT_RESET") return refuse("PUBLIC_DEBATE_WAITS_FOR_RESET");
    if (publicMode === "ONGOING") return refuse("PUBLIC_DEBATE_ONGOING");
    // Task 56h (owner, 7 Nov afternoon): with the author gone and no dig, the report is written from what the page holds, on the presser's own run;
    // only a page holding nothing to write from (no story, no main answer, no report) still asks for a dig first.
    if (debate.author_name_gone === true && (debate.contributions ?? []).length === 0 && debate.story_short === undefined && debate.main_answer_update === undefined
      && (debate.reports ?? []).length === 0) return refuse("PUBLIC_DEBATE_NO_CARRIER");
    const version = (debate.reports ?? []).length + 1 + (publicReportsWriting.get(parts[3]!) ?? 0);
    publicReportsWriting.set(parts[3]!, (publicReportsWriting.get(parts[3]!) ?? 0) + 1);
    // public-f9: with `public=REPORT_STUCK` the version is accepted and never arrives (the page's "taking longer" and "Check again").
    if (publicMode === "REPORT_STUCK") return sendJson(req, res, 202, { state: "WRITING", report_version: version }, C.PublicReportAcceptedSchema);
    const written = setTimeout(() => {
      publicReportsWriting.set(debate.public_ref, (publicReportsWriting.get(debate.public_ref) ?? 1) - 1);
      // The version carries what the page shows now: the thing asked for (the plain texts once staff corrected it), or else the advice line.
      debate.reports = [...(debate.reports ?? []), writtenReport(version, iso(Date.now()), mockReviewed(debate))];
      // The new report covers the page as it is now.
      delete debate.report_older;
    }, PUBLIC_REPORT_MS);
    written.unref();
    return sendJson(req, res, 202, { state: "WRITING", report_version: version }, C.PublicReportAcceptedSchema);
  }
  if (path === "/v1/deployment" && isGet) return sendJson(req, res, 200, DEPLOYMENT, C.DeploymentSchema);

  // ---- asking ----
  // V4 start step, Task 80 (start-step.ts): the clarifying questions and the step before Start, its lists as they come, the merge,
  // combine and fit, for the mock's person on its plan. Intent first (Task 9): and the check at Next, its own call (…/paths/check).
  // Final review A9 (c): the clarifying questions are a signed-in person's (auth "user" in the real API): a stranger gets 401.
  if (sessionOut && path === "/v1/asks/clarify" && method === "POST") return sendJson(req, res, 401, { error: "SESSION_REQUIRED" });
  if (await routeStartStep(req, res, path, method, { plan: planMode })) return;
  // The dig brief (dig-brief.ts): a made-up brief for the point the page names, by the scene the `brief=` switch picks.
  if (path === "/v1/asks/dig-brief" && method === "POST") {
    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch {
      body = null;
    }
    // A brief inside the person's private copy is refused first as Start would refuse that dig (private-copy-seed.ts briefOf).
    const copyRefused = privateCopyMock.briefOf(body);
    if (copyRefused !== null) return sendJson(req, res, copyRefused.status, copyRefused.body);
    const briefed = C.DigBriefRequestSchema.safeParse(body);
    if (briefed.success) {
      const own = "public_ref" in briefed.data ? briefed.data.public_ref : ownMapPublicRef(briefed.data.parent_run_id);
      const stale = own === null ? null : staleDigRefusal("BRIEF", { public_ref: own, places: [briefed.data.place], ...("dig_ref" in briefed.data ? { dig_ref: briefed.data.dig_ref } : {}) });
      if (stale !== null) return sendJson(req, res, stale.status, stale.body);
      // An open point of a public page is refused as its dig would be; one that can start is briefed as a disputed point.
      const shown = "public_ref" in briefed.data ? publicDebates.get(briefed.data.public_ref) : undefined;
      // One kept private counts the copy's own list, which `briefOf` has asked above.
      const point = shown === undefined || !("public_ref" in briefed.data) || "keep_private" in briefed.data ? undefined
        : publicPointAnswer(mockReviewed(shown), { places: [briefed.data.place], dig_ref: briefed.data.dig_ref }, heldPublicCards(shown));
      if (point !== undefined && "error" in point) return sendJson(req, res, point.status, { error: point.error, message: point.error });
    }
    // A narrower point's place reads the debate the request names: the person's own run, or the public page.
    const answer = mockDigBriefAnswer(body, digBriefScene, (request, under) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const openNow: readonly any[] = ("parent_run_id" in request ? runs.get(request.parent_run_id)?.answer?.open_now : publicDebates.get(request.public_ref)?.open_now) ?? [];
      return openNow.some((item) => item.kind === "STILL_OPEN" && item.under === under);
    }, (request) => !("parent_run_id" in request) || openPointOfAnswer(runs.get(request.parent_run_id)?.answer, request.place) !== null);
    if (answer.status === 200) mockAsksOnce("briefs", JSON.stringify(body));
    if (answer.delayMs > 0) await new Promise((resolveWait) => setTimeout(resolveWait, answer.delayMs));
    return sendJson(req, res, answer.status, answer.body, answer.status === 200 ? C.DigBriefResponseSchema : undefined);
  }
  if (path === "/v1/asks/room" && isGet) {
    // V4 start step, Task 80 (read-f3): under the room scenes PLANFAILS and PLANFAILSALL the read fails, so "Checking your plan…" can be seen.
    if (startRoomReadOutcome() === "FAIL") return sendJson(req, res, 503, { error: "MOCK_FAILURE", message: "MOCK_FAILURE" });
    // A read for a dig names its parent, mode and picks (DRAFT query part); today's query rules read the rest.
    const all = Object.fromEntries(url.searchParams);
    const whole = C.AskRoomQuerySchema.safeParse(all);
    const split = whole.success ? { query: all, dig: Object.fromEntries(Object.entries(all).filter(([key]) => key.startsWith("dig_"))) } : splitRoomQuery(all);
    const query = whole.success ? whole : C.AskRoomQuerySchema.safeParse(split.query);
    const dig = DraftRoomQueryPartSchema.safeParse(split.dig);
    if (!query.success || !dig.success) {
      return sendJson(req, res, 400, {
        error: "MALFORMED_REQUEST", message: "The room query does not pass AskRoomQuerySchema (or its draft dig part).",
        issues: query.success ? dig.error?.issues : query.error.issues
      });
    }
    // A dig of the person's own debate, or of a public page (named by the page): a dig's read either way.
    const digMode = dig.data.dig_parent === undefined && dig.data.dig_public_ref === undefined ? null : dig.data.dig_mode ?? "quick";
    // V4 start step, Task 80: the read's depth sets each path count's share in its start step.
    return sendDraftable(withShareScope(roomRead(roomMode, Date.now(), planMode, anyInvestigationOpen(), digMode, query.data.depth,
      query.data.answer_length), draftView),
      C.AskRoomResponseSchema, stripRoom, issuesOf(DraftRoomPartSchema));
  }
  if (path === "/v1/asks" && method === "POST") return postAsk(req, res);

  // ---- billing ----
  if (path === "/v1/billing/usage" && isGet) {
    // W2-7 (draft): the borrow notices ride the usage read once the contract knows them.
    return sendDraftable(billingUsage(), C.BillingUsageResponseSchema, stripUsage, issuesOf(usageDraftSchema));
  }
  if (path === "/v1/billing/plans" && isGet) {
    const countryParam = url.searchParams.get("country");
    const table = billingPlans(countryParam);
    const signedIn = !sessionOut && sessionOf(req.headers.cookie) !== null;
    // With a Quaderno key, a place the table would price is priced by Quaderno instead (MOCK_QUADERNO_API_KEY_PATH).
    if (QUADERNO === null || table.place.status !== "PRICED") return sendJson(req, res, 200, withPurchase(table, signedIn), C.BillingPlansResponseSchema);
    const place = { country: table.place.country!, postalCode: null };
    const priced = await QUADERNO(place).catch(() => null);
    return sendJson(req, res, 200, withPurchase(billingPlans(countryParam, priced), signedIn), C.BillingPlansResponseSchema);
  }
  if (path === "/v1/billing/subscription" && isGet) return sendJson(req, res, 200, billingSubscription(), C.BillingSubscriptionResponseSchema);
  if (path === "/v1/billing/invoices" && isGet) return sendJson(req, res, 200, { invoices: [] }, C.BillingInvoicesResponseSchema);
  if (path === "/v1/billing/subscription/withdraw" && method === "POST") {
    // As the API (owner ruling 2026-11-04): the signed-in session withdraws with an empty body, no step-up.
    const body = await readJsonBody(req).catch(() => null);
    if (body !== null && (typeof body !== "object" || Object.keys(body).length > 0)) {
      return sendJson(req, res, 400, { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    }
    if (planMode === "FREE" || withdrawnAt !== null) return sendJson(req, res, 409, { error: "NOT_SUBSCRIBED", message: "NOT_SUBSCRIBED" });
    withdrawnAt = Date.now();
    return sendJson(req, res, 200, { refund: "18.00", currency: "EUR" }, C.BillingWithdrawResponseSchema);
  }


  // ---- answers ----
  if (path === "/v1/answers" && isGet) {
    const limit = positiveInt(url.searchParams.get("limit"), 50);
    const offset = positiveInt(url.searchParams.get("offset"), 0);
    if (limit === null || limit < 1 || offset === null) {
      return sendJson(req, res, 400, { error: "MALFORMED_REQUEST", message: "limit and offset must be whole numbers (limit at least 1)." });
    }
    return sendDraftable(answerIndex(limit, offset), C.AnswerIndexSchema, stripAnswerIndex, answerIndexDraftProblems);
  }
  if (parts[1] === "answers" && parts.length >= 3 && isGet) {
    const run = runsByAnswer.get(parts[2]!);
    if (run === undefined || run.answer === undefined || stateOf(run) !== "SETTLED") {
      return notFound(req, res, "ANSWER_NOT_FOUND", "No answer with this id.");
    }
    const version = url.searchParams.get("version");
    if (version !== null && version !== "1") return notFound(req, res, "ANSWER_VERSION_NOT_FOUND", "Only version 1 exists.");
    const sub = parts.slice(3).join("/");
    if (sub === "") return sendDraftable(answerNow(run), C.AnswerSchema, stripAnswer, checkAnswerDraft);
    if (sub === "story") return sendJson(req, res, 200, storyRead(run), C.AnswerStorySchema);
    if (sub === "map") return notFound(req, res, "MAP_VIEW_NOT_FOUND", "This debate has no map view (the debate-shape row was off).");
    if (sub === "disclosure") return sendJson(req, res, 200, seed.disclosure(run.answerId!), C.AnswerDisclosureSchema);
    if (sub === "inspection") return sendJson(req, res, 200, inspection(run.answer), C.InspectionSchema);
    if (sub === "ledger-digest") return sendJson(req, res, 200, ledgerDigest(run.answer), C.ExecutionLedgerDigestSchema);
    if (parts[3] === "nodes" && parts.length === 5) {
      const node = run.answer.nodes.find((candidate: { node_id: string }) => candidate.node_id === parts[4]);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const nodeDraft = (body: any) => issuesOf(DraftNodeWebSchema)({ sources: body.sources, looked_up_checked: body.looked_up_checked });
      return node === undefined ? notFound(req, res, "NODE_NOT_FOUND", "No such point.") : sendDraftable(node, C.NodeSchema, stripNode, nodeDraft);
    }
  }

  // ---- the Delete of a private debate (delete-mock.ts), and a deleted one's own routes: read by nobody ----
  if (parts[1] === "debates" && ((parts.length === 3 && method === "DELETE") || (parts.length === 4 && parts[3] === "deletion" && isGet))) {
    if (sessionOut) return sendJson(req, res, 401, { error: "SESSION_REQUIRED" });
    const target = parts[2]!;
    const body = isGet ? null : await readJsonBody(req).catch(() => null) as { step_up_grant?: unknown } | null;
    if (!runs.has(target)) return notFound(req, res, "NOT_FOUND", "No debate with this id.");
    const answer: DeleteAnswer = isGet ? deletions.read(target)
      : deletions.press(target, body?.step_up_grant, (token) => takeGrant(token, "DELETE_PRIVATE_DEBATE", target));
    if (answer === "NO_ANSWER") {
      logRequest(method, req.url ?? "", 0, "<- NO ANSWER (delete=)");
      req.destroy();
      return;
    }
    return sendJson(req, res, answer.status, answer.body, answer.status >= 400 ? undefined : isGet ? C.DebateDeletionSchema : C.PrivateDebateErasureStatusSchema);
  }
  if (parts[1] === "runs" && parts.length >= 3 && deletions.deleted(parts[2]!)) return notFound(req, res, "RUN_NOT_FOUND", "No run with this id.");

  // ---- runs: the one check on the person's own dig of a public debate (migration 0250, dig-check-seed.ts); a stranger has none (401) ----
  if (parts[1] === "runs" && parts.length === 4 && parts[3] === "dig-check" && (isGet || method === "POST")) {
    if (sessionOut) return sendJson(req, res, 401, { error: "SESSION_REQUIRED" });
    const nothingNew = runs.get(parts[2]!)?.publicNothingNew;
    if (isGet && nothingNew !== undefined) return sendJson(req, res, 200, digCheckNothingNewReadOf(nothingNew.decidedAt), C.OwnDigCheckSchema);
    if (isGet) {
      const read = digCheckMock.read(parts[2]!);
      return sendJson(req, res, read.status, read.body, read.status === 200 ? C.OwnDigCheckSchema : undefined);
    }
    const body = await readJsonBody(req).catch(() => undefined);
    const sent = digCheckMock.post(parts[2]!, body);
    const schema = sent.status === 202 ? C.DigCheckVersionAcceptedSchema : sent.body.error === "DIG_CHECK_VERSION_INVALID" ? C.DigCheckVersionRefusedSchema : undefined;
    return sendJson(req, res, sent.status, sent.body, schema);
  }

  // ---- runs: account memory (0131) and investigations (draft), which also take a POST ----
  // ("Make public" reads its own body further on: a body is read once.)
  if (parts[1] === "runs" && parts.length === 4 && method === "POST" && parts[3] !== "publish" && parts[3] !== "publication-review") {
    const run = runs.get(parts[2]!);
    if (run === undefined) return sendJson(req, res, 404, { error: "RUN_NOT_FOUND" });
    const body = await readJsonBody(req).catch(() => undefined);
    if (parts[3] === "last-visit") {
      const parsed = C.LastVisitRecordRequestSchema.safeParse(body);
      if (!parsed.success) return sendJson(req, res, 400, { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      const seenAt = iso(Date.now());
      lastVisits.set(run.runRef, { seen_at: seenAt, items: { ...parsed.data.items } });
      return sendJson(req, res, 200, { seen_at: seenAt }, C.LastVisitRecordedSchema);
    }
    // The person takes back a debate or a dig that waits (the API's cancel, migration 0293): it never starts. Its question, when the
    // ask named a kept one, is in the list again.
    if (parts[3] === "cancel") {
      if (!C.RunCancelRequestSchema.safeParse(body ?? {}).success) return sendJson(req, res, 400, { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      if (run.waiting === true) {
        run.waiting = false;
        run.failedReason = TAKEN_BACK;
        run.quotaUsed = "NONE";
      }
      if (run.failedReason !== TAKEN_BACK) {
        return sendJson(req, res, 409, { error: "RUN_NOT_WAITING", message: "RUN_NOT_WAITING", state: "STARTED" }, C.RunNotCancelledSchema);
      }
      return sendJson(req, res, 200, { state: "CANCELLED", question_kept: returnSavedQuestion(run.runRef) }, C.RunCancelledSchema);
    }
    if (parts[3] === "continue") {
      // V4 start step, Task 57g (the owner's 7 Nov answers; failed-seed.ts mockContinueStep): first the person's own FAILED question, as the
      // API's route tries it first; everything else falls through to the month pause's Continue below, unchanged.
      const stoppedStep = mockContinueStep({ failed: stateOf(run) === "FAILED", running: stateOf(run) === "RUNNING",
        continuable: run.continuable === true, continued: run.continued === true });
      if (stoppedStep !== "MONTH") {
        if (!DraftRunContinueRequestSchema.safeParse(body ?? {}).success) return sendJson(req, res, 400, { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
        if (stoppedStep === "NOT_CONTINUABLE") {
          return sendJson(req, res, 409, { error: "RUN_NOT_CONTINUABLE", message: "RUN_NOT_CONTINUABLE" }, C.RunNotContinuedSchema);
        }
        if (stoppedStep === "CONTINUE") continueStoppedRun(run);
        return sendJson(req, res, 200, { state: "CONTINUING" }, DraftRunContinuedSchema);
      }
      // Draft route (W2-7, money rule): Continue on a debate paused at the month wall, once the new month has started.
      if (run.monthPaused !== true || stateOf(run) !== "RUNNING") return sendJson(req, res, 409, { error: "RUN_NOT_PAUSED", message: "RUN_NOT_PAUSED" });
      if (!DraftRunContinueRequestSchema.safeParse(body ?? {}).success) return sendJson(req, res, 400, { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      if (pauseMode !== "CAN_CONTINUE") {
        return sendJson(req, res, 409, { error: "RUN_PAUSED_UNTIL_RESET", message: "RUN_PAUSED_UNTIL_RESET", until: nextUtcMonth() }, DraftRunContinueRefusedSchema);
      }
      run.monthPaused = false;
      // A dig paused under `dig=PAUSE` then runs its time and finishes, so the click-test sees it through.
      if (run.settlesAfterContinue === true) {
        run.settleAt = Date.now() + RUN_SECONDS * 1000;
        run.storyReadyAt = run.settleAt;
        run.settlesAfterContinue = false;
      }
      return sendJson(req, res, 200, { state: "CONTINUING" }, DraftRunContinuedSchema);
    }
    if (parts[3] === "researched") {
      // W4-4: "Add to researched". READING at once, then the readers' outcome a few seconds later, as the runner's sweep; a guide adds nothing.
      const parsed = C.ResearchedAddRequestSchema.safeParse(body);
      if (!parsed.success) return sendJson(req, res, 400, { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      if (stateOf(run) !== "SETTLED" || run.answer === undefined) {
        return sendJson(req, res, 409, { error: "WEB_RESEARCHED_NOT_NOW", message: "WEB_RESEARCHED_NOT_NOW" }, C.ResearchedRefusedSchema);
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const page: any = (run.answer as any).web?.paths.find((path: any) => path.position_ref === parsed.data.position_ref)?.other_pages
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .find((candidate: any) => candidate.page_ref === parsed.data.page_ref);
      if (page === undefined) return sendJson(req, res, 404, { error: "RUN_NOT_FOUND" });
      if (page.researched === undefined) {
        if (planMode === "FREE") return sendJson(req, res, 409, { error: "WEB_RESEARCHED_NOT_ON_PLAN", message: "WEB_RESEARCHED_NOT_ON_PLAN" }, C.ResearchedRefusedSchema);
        if (roomMode === "FULL" || roomMode === "BLOCKED") return sendJson(req, res, 409, { error: "WEB_RESEARCHED_WAITS_FOR_RESET", message: "WEB_RESEARCHED_WAITS_FOR_RESET" }, C.ResearchedRefusedSchema);
        page.researched = { state: "READING" };
        const settle = setTimeout(() => {
          const { researched: _reading, ...fields } = page;
          page.researched = /guide/iu.test(String(page.title)) ? { state: "ADDS_NOTHING" } : { state: "ADDS", sources: [{ ...fields, page_ref: undefined,
            extract_id: `S99-${String(page.page_ref).replace(/[^0-9]/gu, "").slice(0, 3) || "1"}`, quote: "A made-up line this page was found to hold.", published_on: null }] };
        }, RESEARCHED_READ_MS);
        settle.unref();
      }
      return sendJson(req, res, 202, { state: "READING" }, C.ResearchedAddedSchema);
    }
    if (parts[3] === "dig-links") {
      const parsed = C.DigLinkRecordRequestSchema.safeParse(body);
      if (!parsed.success || parsed.data.child_run_id === run.runRef) return sendJson(req, res, 400, { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      const outcome = linkDig(run.runRef, parsed.data);
      if (outcome === "NOT_OWNED") return sendJson(req, res, 404, { error: "RUN_NOT_FOUND" });
      if (outcome === "CONFLICT") return sendJson(req, res, 409, { error: "DIG_LINK_CONFLICT", message: "DIG_LINK_CONFLICT" });
      return sendJson(req, res, 200, { recorded: true }, C.DigLinkRecordedSchema);
    }
  }
  // R22 W5-1: "Write my report": the new version reads WRITING, then finished (or failed, with the switch report=FAIL). Once a finished version stands: "Keep digging" first.
  if (parts[1] === "runs" && parts.length === 4 && parts[3] === "report" && method === "POST") {
    const investigation = investigationOf(parts[2]!);
    if (investigation === undefined) return notFound(req, res, "RUN_NOT_FOUND", "No run with this id.");
    // V4 start step, Task 81 (public-f25; branches.ts): under `#reportwaits` in the debate's question its next report is not its first, so
    // the press waits for the reset (409, nothing closes or starts), as the API answers the owner of a public debate (Task 56b).
    const waits = mockReportRefusal(runs.get(investigation.root_run_id)?.question ?? "");
    if (waits !== null) return sendJson(req, res, waits.status, waits.body, C.PublicDebateRefusedSchema);
    const newest = investigation.closings.at(-1);
    if (investigation.state === "CLOSED" && newest?.report !== "FAILED") return sendJson(req, res, 409, { error: "INVESTIGATION_CLOSED", message: "INVESTIGATION_CLOSED" });
    investigation.state = "CLOSED";
    const closing: Investigation["closings"][number] = { report_version: investigation.closings.length + 1, closed_at: iso(Date.now()), report: "WRITING", answer_id: null };
    investigation.closings.push(closing);
    const outcome = reportMode;
    setTimeout(() => {
      closing.report = outcome === "FAIL" ? "FAILED" : "READY";
      closing.answer_id = outcome === "FAIL" ? null : runs.get(investigation.root_run_id)?.answerId ?? null;
    }, REPORT_WRITING_MS);
    return sendJson(req, res, 202, { state: "WRITING", report_version: closing.report_version, waiting_for_digs: 0 }, C.InvestigationReportAcceptedSchema);
  }
  // R22 W5-1: "Keep digging".
  if (parts[1] === "runs" && parts.length === 4 && parts[3] === "reopen" && method === "POST") {
    const investigation = investigationOf(parts[2]!);
    if (investigation === undefined) return notFound(req, res, "RUN_NOT_FOUND", "No run with this id.");
    const newest = investigation.closings.at(-1);
    if (newest?.report === "WRITING") return sendJson(req, res, 409, { error: "INVESTIGATION_REPORT_WRITING", message: "INVESTIGATION_REPORT_WRITING", report_version: newest.report_version }, C.InvestigationReportWritingSchema);
    investigation.state = "OPEN";
    return sendJson(req, res, 200, { state: "OPEN" }, C.InvestigationReopenedSchema);
  }
  if (parts[1] === "runs" && parts.length === 5 && parts[3] === "investigation" && parts[4] === "close" && method === "POST") {
    // Draft: "Write my report" closes the investigation and writes a new report version (earlier ones are kept).
    const investigation = investigationOf(parts[2]!);
    if (investigation === undefined) return sendJson(req, res, 404, { error: "INVESTIGATION_NOT_FOUND" });
    if (investigation.state === "OPEN") {
      investigation.state = "CLOSED";
      const root = runs.get(investigation.root_run_id);
      investigation.closings.push({
        report_version: investigation.closings.length + 1, closed_at: iso(Date.now()), report: "READY", answer_id: root?.answerId ?? null
      });
    }
    return sendJson(req, res, 200, investigationBody(investigation), DraftInvestigationSchema);
  }

  // "Make public" (publish-mock.ts): the publish press, answered as the setting says once its delay has passed; the approval panel's read
  // and its ask. A stranger has neither (401, as the API's user routes).
  if (parts[1] === "runs" && parts.length === 4 && (parts[3] === "publish" || parts[3] === "publication-review")) {
    if (sessionOut) return sendJson(req, res, 401, { error: "SESSION_REQUIRED" });
    const run = runs.get(parts[2]!);
    if (run === undefined) return notFound(req, res, "RUN_NOT_FOUND", "No run with this id.");
    if (parts[3] === "publication-review") {
      if (isGet) return sendJson(req, res, 200, publicationReviewOf(publishOutcome, reviewAsked.has(run.runRef)), C.PublicationReviewStateSchema);
      if (method === "POST") {
        reviewAsked.add(run.runRef);
        return sendJson(req, res, 200, { state: "UNDER_REVIEW" });
      }
    }
    if (parts[3] === "publish" && method === "POST") {
      // As the API (apps/api/src/index.ts, POST /v1/runs/:id/publish): a grant not given for this debate, a debate already public and one
      // with no finished answer all answer the same 404; a dig 409. Only then is the setting's answer given.
      const body = await readJsonBody(req).catch(() => null) as { step_up_grant?: unknown } | null;
      if (!takeGrant(body?.step_up_grant, "PUBLISH", run.runRef)) return notFound(req, res, "RUN_NOT_FOUND", "No run with this id.");
      if (runIsDig(run)) return sendJson(req, res, 409, { error: "DIG_NOT_PUBLISHABLE", message: "DIG_NOT_PUBLISHABLE" });
      if (runVisibility(run, false).state === "PUBLISHED" || stateOf(run) !== "SETTLED") return notFound(req, res, "RUN_NOT_FOUND", "No run with this id.");
      if (publishDelaySeconds > 0) await new Promise((resolve) => setTimeout(resolve, publishDelaySeconds * 1000));
      const publicRef = `f5${run.runRef.slice(2)}`;
      const answer = publishAnswer(publishOutcome, publicRef);
      if (publishPublishes(publishOutcome)) publishedRuns.set(run.runRef, publicRef);
      if (publishOutcome === "REMOVED") removalNoticeWaiting = true;
      return sendJson(req, res, answer.status, answer.body, undefined, answer.headers);
    }
  }

  // ---- runs ----
  if (parts[1] === "runs" && parts.length >= 3 && isGet) {
    const run = runs.get(parts[2]!);
    if (run === undefined) return notFound(req, res, "RUN_NOT_FOUND", "No run with this id.");
    const sub = parts.slice(3).join("/");
    // W2-7 (draft): a debate paused at the month wall says so once the contract knows `month_pause`.
    // Draft (journey-d2): the start time rides along on the draft view, and on the normal view once the contract knows it.
    if (sub === "") {
      // As the API: only a page that says it reads `waits_for_ais` gets it.
      const { waits_for_ais: waitsForAis, ...body } = runProjection(run);
      const asked = waitsForAis !== undefined && url.searchParams.get(C.READS_AIS_WAIT_QUERY) === "1" ? { ...body, waits_for_ais: waitsForAis } : body;
      return sendDraftable(withStartedAt(asked, run, draftView), C.RunProjectionSchema, stripRun,
        (body: unknown) => [...issuesOf(runDraftSchema)(body), ...issuesOf(runStartDraftSchema)(body)]);
    }
    if (sub === "answer") {
      if (stateOf(run) !== "SETTLED" || run.answer === undefined) return notFound(req, res, "ANSWER_NOT_FOUND", "This run has no answer yet.");
      return sendDraftable(answerNow(run), C.AnswerSchema, stripAnswer, checkAnswerDraft);
    }
    if (sub === "progress") return sendProgress(req, res, run);
    if (sub === "last-visit") return sendJson(req, res, 200, lastVisits.get(run.runRef) ?? { seen_at: null, items: null }, C.LastVisitSchema);
    if (sub === "dig-links") return sendJson(req, res, 200, digLinksOf(run.runRef), C.DigLinksSchema);
    // Each path's AI calls (calls-seed.ts): a debate's paths, or a dig's one; nothing yet before it settles. The totals count
    // the run and every settled dig below it, as the API does.
    if (sub === "calls") {
      const own = mockCallsOf(run);
      if (own === null) return sendJson(req, res, 200, { run_ref: run.runRef, paths: [], whole: [] }, C.RunCallsSchema);
      return sendJson(req, res, 200, { ...own, totals: mockTotalsOf(run)! }, C.RunCallsSchema);
    }
    if (sub === "investigation") {
      // Draft route (W1-6 / W3-2): the investigation this run belongs to.
      const investigation = investigationOf(run.runRef);
      if (investigation === undefined) return sendJson(req, res, 404, { error: "INVESTIGATION_NOT_FOUND" });
      // The website reads report versions (R22 W5-1); the draft view keeps the older shape, with its dig links and closings, and its
      // website's shape at ?shape=reports.
      const reports = investigationReports(investigation);
      if (!draftView) return sendJson(req, res, 200, reports, C.InvestigationReportsSchema);
      if (url.searchParams.get("shape") === "reports") return sendJson(req, res, 200, reports, C.InvestigationReportsSchema);
      return sendJson(req, res, 200, investigationBody(investigation), DraftInvestigationSchema);
    }
    if (sub === "events") return streamEvents(req, res, run);
    // report-f15 / public-f26: PUBLISHED or PRIVATE as the contract says it; the draft view adds the stage before or after the check.
    if (sub === "visibility") {
      // The contract names the stages before and after the check (RUN_VISIBILITY_PUBLIC_STAGES), so the normal view sends them too.
      return draftView ? sendJson(req, res, 200, runVisibility(run, true)) : sendJson(req, res, 200, runVisibility(run, true), C.RunVisibilitySchema);
    }
    // The owner's own map of a public debate: what its page shows that the answer does not, read from the page its visibility names, by
    // the API's own rule (apps/api/src/public-tree.ts ownerPublicChangesOf). A question that is not public, or a page the mock does not
    // seed, has none (404, as the API answers a debate that is not public).
    if (sub === "public-changes") {
      const visibility = runVisibility(run, false);
      const seeded = visibility.state === "PUBLISHED" ? publicDebates.get(String(visibility.public_ref)) : undefined;
      if (seeded === undefined || mockReview.get(String(visibility.public_ref))?.hidden === true) {
        return notFound(req, res, "DEBATE_NOT_FOUND", "This debate is not public.");
      }
      const reviewed = mockReviewed(seeded);
      const query = new URL(req.url ?? "/", "http://mock").searchParams;
      // A path dug from an open point of the answer only for a page that says it knows such places, as the API does.
      const readsPoints = query.get(C.READS_OPEN_POINTS_QUERY) === "1";
      const shown = readsPoints ? reviewed : pageWithoutOpenPoints(C.PublicDebateSchema.parse(reviewed));
      const changes = ownerPublicChangesOf(C.PublicDebateSchema.parse(shown));
      // Which cards are taken, and that they may be linked, only for a page that says it reads them, as on the public read.
      if (query.get(C.READS_CARDS_QUERY) !== "1") return sendJson(req, res, 200, changes, C.OwnerPublicChangesSchema);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const joined = (ref: string): any => (shown.contributions ?? []).find((one: any) => one.position_ref === ref && one.joined_cards !== undefined)?.joined_cards;
      return sendJson(req, res, 200, { ...changes,
        added_paths: changes.added_paths.map((path) => (joined(path.position_ref) === undefined ? path : { ...path, joined_cards: joined(path.position_ref), joined_count: joined(path.position_ref).length })),
        ...(shown.dug_cards === undefined ? {} : { dug_cards: shown.dug_cards }), held_cards: heldPublicCards(shown, readsPoints),
        ...(publicCardsMode === "NO_LINK" ? {} : { cards_link: true }) }, C.OwnerPublicChangesSchema);
    }
  }

  logRequest(method, req.url ?? "", 404, "<- NOT MOCKED");
  res.writeHead(404, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify({ error: "NOT_MOCKED", message: `The mock does not serve ${method} ${path}.` }));
}

const server = createServer((req, res) => {
  route(req, res).catch((failure) => {
    process.stderr.write(`[mock] handler crashed for ${req.method} ${req.url}: ${failure instanceof Error ? failure.stack : String(failure)}\n`);
    if (!res.headersSent) {
      res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "MOCK_CRASHED", message: "The mock failed on this request; see its log." }));
    } else {
      res.end();
    }
  });
});

server.on("error", (failure: NodeJS.ErrnoException) => {
  process.stderr.write(`[mock] cannot listen on ${HOST}:${PORT}: ${failure.code ?? failure.message}\n`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  process.stdout.write(`${JSON.stringify({
    mock: "ready",
    url: `http://${HOST}:${PORT}`,
    engine_dir: ENGINE_DIR,
    seeded_bodies_checked: CHECKED,
    room: roomMode,
    ask: askMode,
    onecompany: oneCompanyMode,
    samecompany: sameCompanyMode,
    unchecked: uncheckedMode,
    mixed: mixedMode,
    plan: planMode,
    plans_tax: QUADERNO === null ? "TABLE" : "QUADERNO",
    draft_fields_sent: draftServed(C.AnswerSchema, runs.get(RUN_SETTLED)!.answer, stripAnswer),
    seed_runs: {
      settled: RUN_SETTLED, running: RUN_RUNNING, waiting: RUN_WAITING, failed: RUN_FAILED, story_writing: RUN_STORY_WRITING,
      free: RUN_FREE, search_failed: RUN_SEARCH_FAILED, dig: RUN_DIG,
      // W2-7: the dig trail (own view at level 1, then levels 2 and 3) and the debate paused at the month wall.
      dig_own_view: DIG_RUNS.ownView, dig_level_two: DIG_RUNS.levelTwo, dig_level_three: DIG_RUNS.levelThree, dig_deepest: DEEPEST_DIG.runRef, paused: RUN_PAUSED,
      // The owner's answers of 5 Nov: the debate with a failed dig per reason group, and the failed question that used some.
      failed_digs: FAILED_DIGS_PARENT.runRef, failed_some: RUN_FAILED_SOME.runRef
    }
  })}\n`);
});

function shutdown(): void {
  for (const stream of openStreams) stream.end();
  server.close(() => process.exit(0));
  server.closeAllConnections();
  setTimeout(() => process.exit(0), 1000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
