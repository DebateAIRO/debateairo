/*
 * V4 start step, Task 80 (spec 2026-11-03 §2, §4.1; items ask-f9, choose-d2, ask-f2; owner answers Q8 and Q14; Task 76d's clarify
 * members; 4 Nov night: ask-d3, read-f1, read-f3): THE STEP BEFORE START, played by the mock for the click-test. Plain words:
 *  - Intent first (plan 2026-12-21, Task 9): POST /v1/asks/paths/check is the check at Next, its own call (the signed check, the
 *    language offer or the refusal, then one end); `#mix` asks for the language first there.
 *  - POST /v1/asks/paths/lists streams made-up lists as the real step does (the posted check echoed first, then each seat's progress
 *    and list, one cut, late lists after it, one end), on a scene the question names: none (the default), `#slowpaths`, `#failpaths`
 *    or `#fewpaths`. Seats: Plus 4, Free 2. It is posted with the signed check, the box line and every answer said; one viewpoint of
 *    the first list says the first answer back, and the lists are signed with the box material, which one merge never mixes.
 *  - The same words from the mock's one person (same check, level, language choice and box material) are read once in the mock's life:
 *    a second post replays the same lists, and nothing is counted again (ask-f9).
 *  - …/merge streams one menu (the AI's, also from a single list); a late merge keeps every earlier path byte for byte and adds
 *    the late lists' paths at the end, marked new. …/combine and …/fit answer JSON; `#failcombine` makes a combine answer NONE.
 *  - Every reference is the mock's own (`<base64url JSON>.mock`): it names its kind, the read line's hash, the plan and the settings
 *    version. Nothing is secret and no signature is checked; POST /v1/asks reads the plan and the version back (startAskRefusal).
 *  - The room read's start step (How wide and each path count's share, made-up shares) and the room scenes `#siteupdated`,
 *    `#planfails` and `#planfailsall`, set by the switch `roomscene=` (a room read comes before any question is typed).
 *  - POST /v1/asks/clarify: version 2's members (each answer's sentence, the place question marked, "What do you care about most?"),
 *    the scenes `#none`, `#fail`, `#slow`, `#late`, `#purposeonly`, `#nopurpose`, and read-f1's reworded second reading. Design
 *    Document v2 (16b): every AI reply also says the question back in one made-up sentence that fits its own questions (`restatement`,
 *    with the answer the mock's AI assumed for each), so step 2 shows "How we read your question"; `#noread` leaves it out. Asked
 *    `with_outcome` (intent first, Task 9), the reply also has the outcome question, one answer's brief null; `#thing` (final review
 *    A9) has its AI assume an answer that asks for a thing, so changing nothing sends a result answer and the debate builds a result.
 *  - Final review A9: `#checkdown` makes the first lists post of a reading find its check unavailable (none CHECK_UNAVAILABLE), as the
 *    API's lists may; "Show me the paths" again reads the lists, since the API forgets a check that could not answer.
 *  - What the calls before Start add to the usage read (they count even without Start), and the counters `/__mock/state` shows.
 * Every body is the contract's (packages/contract) and is checked before it is sent; server.ts runs startStepSelfCheck at its start.
 */
import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  AskClarifyRequestSchema, AskClarifyResponseSchema, assumedPurposeAnswersOf, FREE_PUBLIC_NOTICE_REQUIRED, SignedStartMenuSchema, START_PATHS_INVALID,
  START_PATHS_NARROWED, START_PATHS_STALE, START_STEP_LIMITS, askQuestionMaxBytes, StartCheckEventSchema, StartCheckRequestSchema, StartCombineRequestSchema,
  StartCombineResponseSchema, StartFitRequestSchema, StartFitResponseSchema, StartListsEventSchema, StartListsRequestSchema, StartMergeEventSchema,
  StartMergeRequestSchema, startListNosOfMenu, StartStepRoomSchema, type AskClarifyRequest, type AskClarifyResponse, type AskRequest,
  type ClarifyOutcomeQuestion, type ClarifyQuestion, type ClarifyRestatement, type PurposeAnswer, type SignedStartList, type SignedStartMenu,
  type StartAngle, type StartCheckEvent, type StartCombineRequest, type StartCombineResponse, type StartFitRequest, type StartFitResponse,
  type StartList, type StartListsEvent, type StartListViewpoint, type StartMenu, type StartMenuPath, type StartMenuViewpoint,
  type StartMergeEvent, type StartMergeRequest, type StartStepRoom
} from "../../packages/contract/src/index.js";
import { ASK_CLARIFY_PAGE_WAIT_MS } from "../../apps/ui/lib/v4/clarifyWait.js";

export type StartMockPlan = "PLUS" | "FREE";
type Timed = Readonly<{ atMs: number; event: StartListsEvent }>;

/** The lists scenes, named anywhere in the question line (as `#mix` is). `#siteupdated` also starts the room scene of that name. */
export const START_MOCK_SCENES = Object.freeze(["#slowpaths", "#failpaths", "#fewpaths", "#siteupdated"] as const);
/**
 * The room scenes (switch `roomscene=`): SITEUPDATED (owner answer Q8), 30 s after the first room read the room names the next
 * settings version, whose paid How wide is [3, 5]; PLANFAILS (read-f3), the first two room reads fail and later ones answer;
 * PLANFAILSALL, every room read fails.
 */
export const START_ROOM_SCENES = Object.freeze(["NONE", "SITEUPDATED", "PLANFAILS", "PLANFAILSALL"] as const);
export type StartRoomScene = typeof START_ROOM_SCENES[number];

/** The settings version the mock's room reads name (server.ts's room read), and how long #siteupdated waits before the next one. */
const MOCK_SETTINGS_VERSION = 20;
const SITE_UPDATE_AFTER_MS = 30_000;
/** Made-up times (ms after the post). The slow scene's cut mirrors START_STEP_TIMING.cutAtMs (packages/map/src/start-step.ts). */
const CHECK_MS = 600;
const FAIL_MS = 3_000;
const SCENE_TIMES = Object.freeze({
  DEFAULT: Object.freeze({ listMs: Object.freeze([2_000, 4_000, 6_000, 12_000]), cutMs: 6_000 }),
  SLOW: Object.freeze({ listMs: Object.freeze([20_000, 40_000, 70_000, 95_000]), cutMs: 30_000 })
});
const MERGE_MS = 1_500;
const LATE_MERGE_MS = 1_000;
const COMBINE_MS = 1_000;
const FIT_MS = 800;
const HEARTBEAT_MS = 10_000;
/** The clarifying call: as before; `#late` (ask-d3) at 9 s; `#slow` always past the page's own wait (5 s more), whatever that is. */
const CLARIFY_MS = 900;
const CLARIFY_LATE_MS = 9_000;
const CLARIFY_SLOW_MS = ASK_CLARIFY_PAGE_WAIT_MS + 5_000;
const SEATS: Readonly<Record<StartMockPlan, number>> = Object.freeze({ PLUS: 4, FREE: 2 });
/** Made-up shares of today (Free: of the month) a debate of 1, 2, … paths takes: Plus at depth 1, Plus deeper, Free. */
const PLUS_FIRST_SHARES = Object.freeze([6, 9, 12, 15, 18, 21, 24]);
const PLUS_DEEPER_SHARES = Object.freeze([11, 16, 21, 26, 31, 36, 41]);
const FREE_SHARES = Object.freeze([8, 12, 16]);
const ENGLISH = Object.freeze({ code: "en", name: "English" });
const L = START_STEP_LIMITS;

// ---------------------------------------------------------------------------------------------------------------
// The made-up lists: four seats' worth, written for any question. Repeats share a title; two pairs are put together by the merge.
// ---------------------------------------------------------------------------------------------------------------

const ANGLES: Readonly<Record<string, Pick<StartAngle, "kind" | "label">>> = Object.freeze({
  g1: { kind: "OPPOSITE_CASE", label: "The strongest case against" },
  g2: { kind: "ASKER_WORRY", label: "What worries people most" },
  g3: { kind: "PRACTICAL", label: "What it means day to day" },
  g4: { kind: "SPECIFIC", label: "One place that tried it" },
  g5: { kind: "GENERAL", label: "The big picture" },
  g6: { kind: "PRACTICAL", label: "Money and costs" },
  g7: { kind: "SPECIFIC", label: "Who is affected" }
});
type PoolItem = Readonly<{ title: string; question: string; why: string; angle: string }>;
const LIST_POOL: readonly Readonly<{ angles: readonly string[]; items: readonly PoolItem[] }>[] = Object.freeze([
  { angles: ["g1", "g3", "g5"], items: [
    { title: "The cost over ten years", question: "What would it cost over the next ten years, all in?", why: "Money decides most choices like this one.", angle: "g3" },
    { title: "Who gains and who loses", question: "Who would be better off, and who would be worse off?", why: "The same choice lands differently on different people.", angle: "g5" },
    { title: "The strongest case against it", question: "What is the best argument against doing it?", why: "A fair answer meets the other side at its strongest.", angle: "g1" },
    { title: "What the evidence says so far", question: "What do studies and past results say about it so far?", why: "What already happened is the firmest ground.", angle: "g5" },
    { title: "What could go wrong", question: "What could go wrong, and how likely is it?", why: "Risks are easy to skip when a plan sounds good.", angle: "g1" }
  ] },
  { angles: ["g2", "g4", "g6"], items: [
    { title: "The cost over ten years", question: "How much would it cost each year for the next ten years?", why: "The yearly bill is what people feel.", angle: "g6" },
    { title: "What people fear most", question: "What are people most afraid of here, and are those fears borne out?", why: "Fears shape what people accept.", angle: "g2" },
    { title: "A place that already tried it", question: "What happened where this was already tried?", why: "One real case says more than a forecast.", angle: "g4" },
    { title: "Hidden costs nobody counts", question: "Which costs are left out of the usual sums?", why: "The costs nobody counts are often the ones that decide.", angle: "g6" }
  ] },
  { angles: ["g1", "g7"], items: [
    { title: "Who gains and who loses", question: "Which groups gain the most, and which lose the most?", why: "Winners and losers decide whether a plan lasts.", angle: "g7" },
    { title: "The people left out", question: "Who is not part of this debate but would live with the result?", why: "The people left out often pay the most.", angle: "g7" },
    { title: "What would change the answer", question: "Which one fact, if it turned out different, would change the answer?", why: "Knowing what would change it shows how firm it is.", angle: "g1" }
  ] },
  { angles: ["g5", "g6"], items: [
    { title: "The long view, past 2050", question: "How does this look over the long run, past 2050?", why: "Some effects show only after decades.", angle: "g5" },
    { title: "Hidden costs nobody counts", question: "What costs would show up later that nobody counts today?", why: "Late costs change the whole sum.", angle: "g6" },
    { title: "A cheaper way to the same goal", question: "Is there a cheaper way to reach the same goal?", why: "The best plan is not always the first one named.", angle: "g6" }
  ] }
]);
/** The merge's own groups: two viewpoints with these titles go into one path, in the merge's words. */
const MERGED_GROUPS = Object.freeze([
  { titles: ["The cost over ten years", "Hidden costs nobody counts"], title: "What it really costs",
    question: "What would it really cost over the years, the hidden costs included?" },
  { titles: ["The strongest case against it", "What could go wrong"], title: "The case against, and the risks",
    question: "What is the strongest case against it, and what could go wrong?" }
]);
const CARDS: StartMenu["cards"] = [
  { card_id: "cd1", kind: "CHOICE_NOT_WEIGHED", sentence: "Nobody weighed leaving things as they are.",
    new_path: { title: "If nothing changes", question: "What happens if nothing changes at all?" }, fits_path_ref: null, as_question: null },
  { card_id: "cd2", kind: "WHAT_WOULD_CHANGE_IT", sentence: "One number could flip the answer: the real cost.",
    new_path: { title: "The number that decides it", question: "Which single number would change the answer?" }, fits_path_ref: "kp01", as_question: null },
  { card_id: "cd3", kind: "OTHER_READING", sentence: "Your question can also be read as a question about fairness.",
    new_path: { title: "Read as a question of fairness", question: "Is it fair to everyone who would pay for it?" }, fits_path_ref: null,
    as_question: "Is it fair to everyone who would pay for it?" }
];

function listOf(listNo: number): StartList {
  const pool = LIST_POOL[(listNo - 1) % LIST_POOL.length]!;
  return {
    list_no: listNo,
    angles: pool.angles.map((angle_id) => ({ angle_id, ...ANGLES[angle_id]! })),
    viewpoints: pool.items.map((item, at) => ({ viewpoint_id: `pt${String(listNo)}${String(at + 1)}`, title: item.title, question: item.question,
      why: item.why, angle_id: item.angle }))
  };
}

// ---------------------------------------------------------------------------------------------------------------
// References: the mock's own, never secret, read back at POST /v1/asks
// ---------------------------------------------------------------------------------------------------------------

type RefBinding = Readonly<{ question: string; plan: StartMockPlan; version: number }>;
export type MockStartRef = RefBinding & Readonly<{ kind: string }>;

const lineHash = (line: string): string => createHash("sha256").update(line.trim(), "utf8").digest("hex").slice(0, 16);

function signRef(kind: string, binding: RefBinding, extra: Readonly<Record<string, string | number>> = {}): string {
  const body = { k: kind, q: binding.question, p: binding.plan, v: binding.version, ...extra };
  return `${Buffer.from(JSON.stringify(body), "utf8").toString("base64url")}.mock`;
}

function refBodyOf(ref: string): Record<string, unknown> | null {
  const [body, mark, more] = ref.split(".");
  if (body === undefined || mark !== "mock" || more !== undefined) return null;
  try {
    const read: unknown = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return read !== null && typeof read === "object" && !Array.isArray(read) ? read as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** A reference the mock wrote: its kind, the read line's hash, the plan and the settings version; null for anything else. */
export function mockStartRefOf(ref: string): MockStartRef | null {
  const read = refBodyOf(ref);
  if (read === null) return null;
  const { k, q, p, v } = read;
  if (typeof k !== "string" || typeof q !== "string" || (p !== "PLUS" && p !== "FREE") || typeof v !== "number") return null;
  return Object.freeze({ kind: k, question: q, plan: p, version: v });
}

/**
 * Intent first (Task 9): the box material a list or a menu was written from, as the API's `b` (the hash of the box line and the answers
 * said, startBoxHashOf); "-" for one written without it (the lists of mockStartListsScript, a saved question's).
 */
const boxOfRef = (ref: string): string => {
  const b = refBodyOf(ref)?.b;
  return typeof b === "string" ? b : "-";
};
const boxHashOf = (boxLine: string, answers: readonly PurposeAnswer[]): string => createHash("sha256").update(JSON.stringify([boxLine.trim(),
  answers.map((one) => [one.question, one.answer, one.assumed === true, one.result === true, one.brief ?? null])]), "utf8").digest("hex").slice(0, 16);
const boxPart = (box: string): Readonly<Record<string, string>> => (box === "-" ? {} : { b: box });

const bindingOf = (ref: string, fallback: RefBinding): RefBinding => mockStartRefOf(ref) ?? fallback;

// ---------------------------------------------------------------------------------------------------------------
// The room: its scenes and its start step
// ---------------------------------------------------------------------------------------------------------------

let roomScene: StartRoomScene = "NONE";
let roomSceneReads = 0;
/** When #siteupdated's 30 s started: the scene's first room read, or the post that named it in a question. */
let roomSceneClockAt: number | null = null;

/** Starts a room scene afresh (its reads counted from zero); `clockFrom`: its 30 s start then, not at its first room read. */
export function setStartRoomScene(scene: StartRoomScene, clockFrom?: number): void {
  roomScene = scene;
  roomSceneReads = 0;
  roomSceneClockAt = clockFrom ?? null;
}

export function startRoomScene(): StartRoomScene {
  return roomScene;
}

/** One room read under the scene: FAIL makes server.ts answer 503 (read-f3). The first read starts #siteupdated's 30 s. */
export function startRoomReadOutcome(now = Date.now()): "ANSWER" | "FAIL" {
  roomSceneReads += 1;
  roomSceneClockAt ??= now;
  if (roomScene === "PLANFAILSALL") return "FAIL";
  if (roomScene === "PLANFAILS" && roomSceneReads <= 2) return "FAIL";
  return "ANSWER";
}

/** The settings version the room names now: the next one 30 s into #siteupdated (owner answer Q8). */
export function startSettingsVersion(now = Date.now()): number {
  const moved = roomScene === "SITEUPDATED" && roomSceneClockAt !== null && now - roomSceneClockAt >= SITE_UPDATE_AFTER_MS;
  return moved ? MOCK_SETTINGS_VERSION + 1 : MOCK_SETTINGS_VERSION;
}

function roomPartOf(plan: StartMockPlan, depth: number, narrowed: boolean): StartStepRoom {
  if (plan === "FREE") return { lists: "ON", widths: { options: [3], default: 3 }, share_by_paths: [...FREE_SHARES] };
  const options = narrowed ? [3, 5] : [3, 5, 7];
  return { lists: "ON", widths: { options, default: 5 }, share_by_paths: (depth >= 2 ? PLUS_DEEPER_SHARES : PLUS_FIRST_SHARES).slice(0, Math.max(...options)) };
}

/** The room read's `start_step`: the lists run, How wide (Plus [3, 5, 7], [3, 5] after #siteupdated; Free [3]) and made-up shares. */
export function startStepRoomPart(plan: StartMockPlan, depth: number, now = Date.now()): StartStepRoom {
  return roomPartOf(plan, depth, startSettingsVersion(now) > MOCK_SETTINGS_VERSION);
}

const widestOf = (plan: StartMockPlan, now: number): number => Math.max(...startStepRoomPart(plan, 1, now).widths.options);

/** The marker that plays the question check's refusal of details that could identify a person, in text that will be public. */
export const PERSONAL_DETAILS_MARKER = /#personal/iu;
/** The marker with the wording the judge offers instead, in brackets right after it: `#personal(Should I report my neighbour?)`. */
const PERSONAL_DETAILS_ALTERNATIVE = /#personal\(([^)]*)\)/iu;
/** The question check's refusal for it, as the API answers it (422 QUESTION_NOT_STARTED). */
export const PERSONAL_DETAILS_REFUSAL = Object.freeze({ error: "QUESTION_NOT_STARTED", message: "QUESTION_NOT_STARTED", kind: "PERSONAL_DETAILS",
  screen: "REFUSE", emergency_number: false });
type PersonalDetailsRefusal = typeof PERSONAL_DETAILS_REFUSAL & Readonly<{ alternative?: string }>;

/** The refusal for a text, with the wording in brackets after its marker when there is one (the API's `alternative`). */
export function personalDetailsRefusalOf(text: string): PersonalDetailsRefusal {
  const offered = PERSONAL_DETAILS_ALTERNATIVE.exec(text)?.[1]?.trim() ?? "";
  return offered === "" ? PERSONAL_DETAILS_REFUSAL : Object.freeze({ ...PERSONAL_DETAILS_REFUSAL, alternative: offered });
}

/**
 * The question check at Start for an ask whose typed text will be public, as the API judges it: a new question on the Free plan sent
 * with the Free notice, or a dig on a public debate on any plan, refused when its line or its picks say `#personal`. Null: it goes on.
 * The wording offered instead is passed on where the API passes it: for a new question, from the question; for a dig, from its one own
 * view.
 */
export function startAskPersonalRefusal(input: Readonly<{ ask: AskRequest; newQuestion: boolean; plan: StartMockPlan; publicDig: boolean }>):
  PersonalDetailsRefusal | null {
  const { ask } = input;
  const goesPublic = input.newQuestion ? input.plan === "FREE" && ask.free_public_notice === true : input.publicDig;
  if (!goesPublic) return null;
  const picks = (ask.public_parent ?? ask.parent)?.picks ?? [];
  const typed = [ask.question_line, ...picks.map((pick) => pick.text), ...(ask.start_paths?.paths ?? []).flatMap((path) => [path.title, path.question])];
  if (!typed.some((text) => PERSONAL_DETAILS_MARKER.test(text))) return null;
  const views = picks.filter((pick) => pick.kind === "OWN_VIEW");
  const offeredFrom = input.newQuestion ? ask.question_line : views.length === 1 ? views[0]!.text : null;
  return offeredFrom === null ? PERSONAL_DETAILS_REFUSAL : personalDetailsRefusalOf(offeredFrom);
}

/**
 * POST /v1/asks, as the API refuses before anything starts. The Free notice lock (ask-f2, owner answer Q14): the mock's start step
 * is on for every plan, so a Free new question without `free_public_notice` is held, 403. The paths chosen before Start: the
 * question line is never compared (choose-d2: words typed on step 2 are the person's), another plan's references are STALE, and
 * references from an earlier settings version go on unless they hold more paths than the room's widest now (NARROWED, Q8).
 */
export function startAskRefusal(input: Readonly<{ ask: AskRequest; newQuestion: boolean; plan: StartMockPlan; now?: number }>):
  Readonly<{ status: 400 | 403 | 409; error: string }> | null {
  const { ask, plan } = input;
  const now = input.now ?? Date.now();
  if (input.newQuestion && plan === "FREE" && ask.free_public_notice !== true) return { status: 403, error: FREE_PUBLIC_NOTICE_REQUIRED };
  // A dig of one path for each candidate never goes beside the person's own picks (the API's verifyStartPathsAtAsk): refused as a forged list.
  const candidates = (ask.start_paths?.paths ?? []).some((path) => path.members.some((member) => "candidate_no" in member));
  if (candidates && ((ask.parent?.picks?.length ?? 0) > 0 || (ask.public_parent?.picks?.length ?? 0) > 0)) return { status: 400, error: START_PATHS_INVALID };
  const ref = ask.start_check?.ref ?? ask.start_paths?.menu?.ref;
  if (ref === undefined) return null;
  const binding = mockStartRefOf(ref);
  if (binding === null) return { status: 400, error: START_PATHS_INVALID };
  if (binding.plan !== plan) return { status: 409, error: START_PATHS_STALE };
  const chosen = ask.start_paths?.paths.length ?? 0;
  if (binding.version !== startSettingsVersion(now) && chosen > widestOf(plan, now)) return { status: 409, error: START_PATHS_NARROWED };
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// The lists stream's script
// ---------------------------------------------------------------------------------------------------------------

const seatsOf = (question: string, plan: StartMockPlan): number => (/#fewpaths/iu.test(question) ? 1 : SEATS[plan]);

/** The signed check for a line, as the check at Next sends it and the lists stream echoes it: its language and the seats that will write. */
function checkEventOf(question: string, plan: StartMockPlan, version: number): Extract<StartCheckEvent, { event: "check" }> {
  return { event: "check", data: { check_ref: signRef("check", { question: lineHash(question), plan, version }), language: { ...ENGLISH },
    seats: seatsOf(question, plan) } };
}

/**
 * Intent first (Task 9): what the lists were posted with. `checkRef`, the posted check (echoed first); `box`, the box material's hash
 * (each list signed with it, as the API's `b`); `echo`, the first answer said, which one viewpoint of the first list holds in its title.
 */
type ListsMaterial = Readonly<{ checkRef: string; box: string; echo: string | null }>;

/** The made-up viewpoint that says the first answer back, so the page's tests can see the answers arrive (the first list's sixth). */
function echoViewpointOf(answer: string): StartListViewpoint {
  return { viewpoint_id: "pt16", title: cutAtWord(`As you said: ${answer}`, L.titleMaxChars),
    question: cutAtWord(`What changes for the question if: ${answer}?`, L.questionMaxChars), why: "It is what you told us when we asked.", angle_id: "g3" };
}

function listsScriptOf(question: string, plan: StartMockPlan, version: number, material?: ListsMaterial): readonly Timed[] {
  const binding: RefBinding = { question: lineHash(question), plan, version };
  const failing = /#failpaths/iu.test(question);
  const seats = seatsOf(question, plan);
  const times = /#slowpaths/iu.test(question) ? SCENE_TIMES.SLOW : SCENE_TIMES.DEFAULT;
  const box = material?.box ?? "-";
  const checked = checkEventOf(question, plan, version);
  const check: typeof checked = material === undefined ? checked : { event: "check", data: { ...checked.data, check_ref: material.checkRef } };
  const listFor = (seat: number): StartList => {
    const list = listOf(seat);
    const echo = seat === 1 ? material?.echo ?? null : null;
    return echo === null ? list : { ...list, viewpoints: [...list.viewpoints, echoViewpointOf(echo)] };
  };
  const events: Timed[] = [{ atMs: CHECK_MS, event: check }];
  if (failing) {
    for (let answered = 1; answered <= seats; answered += 1) events.push({ atMs: FAIL_MS, event: { event: "progress", data: { answered, of: seats } } });
    events.push({ atMs: FAIL_MS, event: { event: "none", data: { reason: "NO_LISTS" } } }, { atMs: FAIL_MS, event: { event: "end", data: { reason: "NONE" } } });
    return Object.freeze(events);
  }
  // The real step's STREAM cut (packages/map mapRunStartLists): at the cut time once a list is in, else with the first list after it,
  // or when every seat has ended; a list after the cut is late.
  let cut = false;
  let listsIn = 0;
  let lastMs = CHECK_MS;
  for (let seat = 1; seat <= seats; seat += 1) {
    const atMs = times.listMs[seat - 1]!;
    lastMs = atMs;
    if (!cut && listsIn > 0 && atMs > times.cutMs) {
      events.push({ atMs: times.cutMs, event: { event: "cut", data: { lists_in: listsIn } } });
      cut = true;
    }
    events.push({ atMs, event: { event: "progress", data: { answered: seat, of: seats } } });
    const list = { list: listFor(seat), ref: signRef("list", binding, { n: seat, ...boxPart(box) }) };
    if (cut) {
      events.push({ atMs, event: { event: "late_list", data: { list } } });
      continue;
    }
    events.push({ atMs, event: { event: "list", data: { list } } });
    listsIn += 1;
    if (atMs >= times.cutMs) {
      events.push({ atMs, event: { event: "cut", data: { lists_in: listsIn } } });
      cut = true;
    }
  }
  if (!cut) events.push({ atMs: lastMs, event: { event: "cut", data: { lists_in: listsIn } } });
  events.push({ atMs: lastMs, event: { event: "end", data: { reason: "DONE" } } });
  return Object.freeze(events);
}

/** The lists stream for this line and plan, signed under the room's settings version now; each event with its time after the post. */
export function mockStartListsScript(question: string, plan: StartMockPlan, now = Date.now()): readonly Readonly<{ atMs: number; event: StartListsEvent }>[] {
  return listsScriptOf(question, plan, startSettingsVersion(now));
}

// ---------------------------------------------------------------------------------------------------------------
// The merge (first and late), combine and fit
// ---------------------------------------------------------------------------------------------------------------

const pathRefOf = (no: number): string => `kp${String(no).padStart(2, "0")}`;
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function anglesOf(groups: readonly Readonly<{ angles: readonly StartAngle[] }>[]): StartAngle[] {
  const seen = new Map<string, StartAngle>();
  for (const angle of groups.flatMap((group) => group.angles)) if (!seen.has(angle.angle_id)) seen.set(angle.angle_id, { ...angle });
  return [...seen.values()].sort((a, b) => byId(a.angle_id, b.angle_id));
}

/**
 * Places the new viewpoints: one with the title of a shown one is its repeat (up to eight), the rest are shown; then each shown one
 * not yet in a path gets one, two of a merge group together in the group's words.
 */
function placeViewpoints(fresh: readonly StartListViewpoint[], viewpoints: StartMenuViewpoint[], firstRef: number, isNew: boolean):
  Readonly<{ shown: StartMenuViewpoint[]; repeats: StartListViewpoint[]; paths: StartMenuPath[] }> {
  const byTitle = new Map<string, StartMenuViewpoint>();
  for (const one of viewpoints) if (!byTitle.has(one.title)) byTitle.set(one.title, one);
  const shown: StartMenuViewpoint[] = [];
  const repeats: StartListViewpoint[] = [];
  for (const one of fresh) {
    const first = byTitle.get(one.title);
    if (first !== undefined && first.repeat_ids.length < 8) {
      first.repeat_ids.push(one.viewpoint_id);
      repeats.push({ ...one });
      continue;
    }
    const added: StartMenuViewpoint = { ...one, repeat_ids: [] };
    shown.push(added);
    viewpoints.push(added);
    if (first === undefined) byTitle.set(one.title, added);
  }
  const placed = new Set<string>();
  const paths: StartMenuPath[] = [];
  for (const one of shown) {
    if (placed.has(one.viewpoint_id)) continue;
    const group = MERGED_GROUPS.find((candidate) => candidate.titles.includes(one.title));
    const members = group === undefined ? [one] : shown.filter((other) => !placed.has(other.viewpoint_id) && group.titles.includes(other.title));
    for (const member of members) placed.add(member.viewpoint_id);
    const together = members.length > 1 && group !== undefined;
    paths.push({ path_ref: pathRefOf(firstRef + paths.length), title: together ? group.title : one.title, question: together ? group.question : one.question,
      viewpoint_ids: members.map((member) => member.viewpoint_id), put_together: together, is_new: isNew });
  }
  return { shown, repeats, paths };
}

function suggestionsOf(paths: readonly StartMenuPath[]): StartMenu["suggestions"] {
  const suggestions: StartMenu["suggestions"] = [];
  const second = paths[1];
  const last = paths.at(-1);
  if (paths.length >= 3 && second !== undefined && last !== undefined) {
    suggestions.push({ suggestion_id: "sg1", kind: "COMBINE", path_refs: [second.path_ref, last.path_ref], reason: "These two look at the question from close angles." });
  }
  const first = paths[0];
  const fourth = paths[3];
  if (first !== undefined && fourth !== undefined) {
    suggestions.push({ suggestion_id: `sg${String(suggestions.length + 1)}`, kind: "FITS", path_ref: fourth.path_ref, into_path_ref: first.path_ref });
  }
  return suggestions;
}

/**
 * The merge's menu: the first (revision 1) from the lists in by the cut, one list too, always the AI's (source AI, with cards and
 * suggestions); a late one (`prior`) as revision + 1, every earlier path, card and suggestion as it was, the late lists' new paths
 * appended and marked new (a late repeat joins the repeats of the viewpoint it repeats). Lists the menu already holds are skipped.
 * Intent first (Task 9): the menu is signed with its lists' box material (`b`), as the API signs it.
 */
export function mockStartMenu(lists: readonly SignedStartList[], prior: SignedStartMenu | null): Readonly<{ source: "AI" | "CODE"; menu: SignedStartMenu }> {
  const fallback: RefBinding = { question: "", plan: "PLUS", version: startSettingsVersion() };
  if (prior === null) {
    const head = lists[0];
    const binding = head === undefined ? fallback : bindingOf(head.ref, fallback);
    const viewpoints: StartMenuViewpoint[] = [];
    const placed = placeViewpoints(lists.flatMap((one) => one.list.viewpoints), viewpoints, 1, false);
    const menuId = createHash("sha256").update(lists.map((one) => one.ref).join(" "), "utf8").digest("base64url").slice(0, 22);
    const menu: StartMenu = { menu_id: menuId, revision: 1, language: { ...ENGLISH }, angles: anglesOf(lists.map((one) => one.list)),
      viewpoints: placed.shown, repeats: placed.repeats, paths: placed.paths, cards: structuredClone(CARDS), suggestions: suggestionsOf(placed.paths) };
    const box = head === undefined ? "-" : boxOfRef(head.ref);
    return Object.freeze({ source: "AI" as const, menu: { menu, ref: signRef("menu", binding, { id: menuId, r: 1, ...boxPart(box) }) } });
  }
  const binding = bindingOf(prior.ref, fallback);
  const held = new Set(startListNosOfMenu(prior.menu));
  const late = lists.filter((one) => !held.has(one.list.list_no));
  const before = structuredClone(prior.menu);
  const viewpoints = before.viewpoints;
  const refs = before.paths.map((path) => Number(path.path_ref.slice(2)));
  const placed = placeViewpoints(late.flatMap((one) => one.list.viewpoints), viewpoints, Math.max(0, ...refs) + 1, true);
  const revision = before.revision + 1;
  const menu: StartMenu = { ...before, revision, angles: anglesOf([before, ...late.map((one) => one.list)]), viewpoints,
    repeats: [...before.repeats, ...placed.repeats], paths: [...before.paths, ...placed.paths] };
  return Object.freeze({ source: "AI" as const, menu: { menu, ref: signRef("menu", binding, { id: menu.menu_id, r: revision, ...boxPart(boxOfRef(prior.ref)) }) } });
}

/** At most `max` UTF-16 units, cut at a word edge (never inside a surrogate pair). */
function cutAtWord(text: string, max: number): string {
  const clean = text.replace(/\s+/gu, " ").trim();
  if (clean.length <= max) return clean;
  let cut = clean.slice(0, max);
  const space = cut.lastIndexOf(" ");
  if (space > 0) cut = cut.slice(0, space);
  else if (/[\uD800-\uDBFF]/u.test(cut.slice(-1))) cut = cut.slice(0, -1);
  return cut.trim();
}

/** One question for several points: the AI's made-up words over the members, or NONE when `#failcombine` is in the line or a point. */
export function mockStartCombine(request: StartCombineRequest, plan: StartMockPlan = "PLUS"): StartCombineResponse {
  const line = request.context.kind === "MENU" ? request.context.question_line : "";
  const texts = [line, ...request.members.flatMap((member) => [member.title ?? "", member.question])];
  if (texts.some((text) => /#failcombine/iu.test(text))) return { source: "NONE", reason: "TRANSPORT" };
  const fallback: RefBinding = { question: lineHash(request.context.kind === "MENU" ? line : request.context.parent_run_id), plan,
    version: startSettingsVersion() };
  const binding = request.context.kind === "MENU" ? bindingOf(request.context.check_ref, fallback) : fallback;
  const titles = request.members.map((member) => member.title ?? cutAtWord(member.question, 40));
  return {
    source: "AI",
    title: cutAtWord(`Together: ${titles.join(" and ")}`, L.pathTitleMaxChars),
    question: cutAtWord(`Taken together: ${request.members.map((member) => member.question).join(" ")}`, L.pathQuestionMaxChars),
    combine_ref: signRef("combine", binding)
  };
}

const wordsOf = (text: string): Set<string> => new Set(text.toLocaleLowerCase("en").match(/\p{L}{4,}/gu) ?? []);

/** Which chosen path the person's own view fits: the first sharing a word of four letters or more with it; none otherwise. */
export function mockStartFit(request: StartFitRequest): StartFitResponse {
  const own = wordsOf(request.own_text);
  const fits = request.paths.find((path) => [...wordsOf(`${path.title} ${path.question}`)].some((word) => own.has(word)));
  return { source: "AI", fits_key: fits?.key ?? null };
}

// ---------------------------------------------------------------------------------------------------------------
// The clarifying questions (version 2's members, Task 76d; read-f1's reworded second reading)
// ---------------------------------------------------------------------------------------------------------------

const PLACE: ClarifyQuestion = { text: "Which country or region is this about?", answers: ["Romania", "The EU as a whole", "Anywhere in general"],
  sentences: ["I mean in Romania.", "I mean the EU as a whole.", "I mean anywhere, in general."], about_place: true };
const WHEN: ClarifyQuestion = { text: "Over what time?", answers: ["The next 5 years", "The next 25 years", "To 2035"],
  sentences: ["I mean the next 5 years.", "I mean the next 25 years.", "I mean up to 2035."] };
/** read-f1: the second reading's wording of WHEN, its answers kept but the last (which the page then sets aside, if it was picked). */
const BY_WHEN: ClarifyQuestion = { text: "By when?", answers: WHEN.answers.slice(0, -1), sentences: WHEN.sentences!.slice(0, -1) };
const PURPOSE: ClarifyQuestion = { text: "What do you want the answer for?", answers: ["To decide how to vote", "To explain it to someone", "To write about it"],
  sentences: ["I want it to decide how to vote.", "I want to explain it to someone.", "I want to write about it."] };
const CARES: ClarifyQuestion = { text: "What do you care about most?", answers: ["The cost", "Fairness", "Safety"],
  sentences: ["What I care about is: the cost.", "What I care about is: fairness.", "What I care about is: safety."] };
/**
 * Intent first (Task 9): the outcome question of version 5, written only when the page asks `with_outcome`. Each answer has its brief;
 * the first asks for a judgement, not a thing, so its brief is null, and it is the one the mock's AI assumed (counted from 1). The page
 * sends an answer whose brief is not null with the `result` mark and that brief (PurposeAnswerSchema), in the lists' `said` and at Start.
 */
const OUTCOME: ClarifyOutcomeQuestion = { text: "What should the answer give you?",
  answers: ["A clear yes or no, with the reasons", "A plan I can follow", "A list of what to check first"],
  sentences: ["I want a clear yes or no, with the reasons.", "I want a plan I can follow.", "I want a list of what to check first."],
  briefs: [null, "Every step in order, with who does it and by when.", "Each thing to check, with what to look for and where to find it."], assumed: 1 };
/**
 * Final review A9 (`#thing`): the same question with the AI's assumption on an answer that asks for a thing ("A plan I can follow", its
 * brief set), as the API's AI assumes for a question that asks for one; the page then sends it marked `result` with its brief.
 */
const OUTCOME_THING: ClarifyOutcomeQuestion = { ...OUTCOME, assumed: 2 };

/**
 * Design Document v2 (16b): how each made-up question reads inside the sentence that says the question back. `lead` and `tail` are
 * the plain words around the answer's words; `phrases` are those words, one per answer of the question (BY_WHEN has WHEN's first
 * two answers, so it takes WHEN's first two phrases); `assumed` is the answer the mock's AI assumed.
 */
type MockReading = Readonly<{ lead: string; phrases: readonly string[]; assumed: number; tail: string }>;
const READINGS: ReadonlyMap<string, MockReading> = new Map([
  [PLACE.text, { lead: "a question about ", phrases: ["Romania", "the EU as a whole", "any country, in general"], assumed: 2, tail: "" }],
  [WHEN.text, { lead: "looking at ", phrases: ["the next 5 years", "the next 25 years", "the years up to 2035"], assumed: 1, tail: "" }],
  [BY_WHEN.text, { lead: "looking at ", phrases: ["the next 5 years", "the next 25 years"], assumed: 1, tail: "" }],
  [PURPOSE.text, { lead: "asked so that you can ", phrases: ["decide how to vote", "explain it to someone", "write about it"], assumed: 1, tail: "" }],
  [CARES.text, { lead: "with ", phrases: ["the cost", "fairness", "safety"], assumed: 0, tail: " mattering most to you" }],
  // As the API's version 5 keeps it: the part's assumed answer (from 0) is the outcome question's own (from 1) less one.
  [OUTCOME.text, { lead: "wanting the answer to give you ", phrases: ["a clear yes or no, with the reasons", "a plan you can follow",
    "a list of what to check first"], assumed: OUTCOME.assumed! - 1, tail: "" }]
]);
/** The most of the question's own words the sentence quotes (a part of plain words holds at most clarifyRestatementTextMaxChars). */
const RESTATED_WORDS_MAX = 240;

/**
 * Design Document v2 (16b): the made-up sentence for a reply's own questions: the question's words (its scene names taken off, cut
 * at RESTATED_WORDS_MAX), then one part for each question the reply has, in the order the page shows them. For the default reply:
 * "You asked: “…” We read it as a question about [any country, in general], looking at [the next 25 years], asked so that you can
 * [explain it to someone], with [the cost] mattering most to you." Exported for the seeded pick-up (saved-questions.ts), whose
 * saved reading carries its sentence as one saved from such a reply does.
 */
export function mockClarifyRestatement(line: string, reply: Extract<AskClarifyResponse, { source: "AI" }>): ClarifyRestatement {
  const words = line.replace(/(?:\s*#[a-z]+)+\s*$/iu, "").trim() || line;
  const quoted = words.length > RESTATED_WORDS_MAX ? `${words.slice(0, RESTATED_WORDS_MAX).trimEnd()}…` : words;
  const asked: ReadonlyArray<Readonly<{ about: number | "purpose" | "cares" | "outcome"; question: ClarifyQuestion }>> = [
    ...reply.questions.map((question, about) => ({ about, question })),
    ...(reply.purpose === undefined ? [] : [{ about: "purpose" as const, question: reply.purpose }]),
    ...(reply.cares === undefined ? [] : [{ about: "cares" as const, question: reply.cares }]),
    ...(reply.outcome === undefined ? [] : [{ about: "outcome" as const, question: reply.outcome }])
  ];
  const parts: ClarifyRestatement["parts"] = [];
  let plain = `You asked: “${quoted}” We read it as `;
  let first = true;
  for (const { about, question } of asked) {
    const reading = READINGS.get(question.text);
    if (reading === undefined || reading.phrases.length !== question.answers.length) continue;
    // The outcome question's part assumes the reply's own assumed answer (counted from 0 there, from 1 in the block; `#thing` moves it).
    const assumed = about === "outcome" && reply.outcome?.assumed !== undefined ? reply.outcome.assumed - 1 : reading.assumed;
    parts.push({ text: `${plain}${first ? "" : ", "}${reading.lead}` }, { about, phrases: [...reading.phrases], assumed });
    plain = reading.tail;
    first = false;
  }
  parts.push({ text: first ? `You asked: “${quoted}”` : `${plain}.` });
  return { parts };
}

/**
 * The reply for a line, by the scene its end names: `#none` none; `#purposeonly` the purpose question alone; `#nopurpose` without it.
 * Design Document v2 (16b): every AI reply carries its sentence (`restatement`), but under `#noread`, whose reply is the default
 * one without it (step 2 then shows as it did before).
 * Intent first (Task 9): `withOutcome` (the request's `with_outcome`), the outcome question after the others, and its part last in
 * the sentence; without it the reply is version 4's, as before.
 */
function clarifyReplyOf(line: string, reworded: boolean, withOutcome = false): AskClarifyResponse {
  if (line.endsWith("#none")) return { source: "NONE" };
  const questions = line.endsWith("#purposeonly") ? [] : structuredClone([PLACE, reworded ? BY_WHEN : WHEN]);
  const asked: Extract<AskClarifyResponse, { source: "AI" }> = line.endsWith("#purposeonly") ? { source: "AI", questions, purpose: structuredClone(PURPOSE) }
    : { source: "AI", questions, ...(line.endsWith("#nopurpose") ? {} : { purpose: structuredClone(PURPOSE) }), cares: structuredClone(CARES) };
  const reply = withOutcome ? { ...asked, outcome: structuredClone(/#thing/iu.test(line) ? OUTCOME_THING : OUTCOME) } : asked;
  return line.endsWith("#noread") ? reply : { ...reply, restatement: mockClarifyRestatement(line, reply) };
}

/** The first line whose reading had questions; a later, different line gets them reworded (read-f1). */
let firstClarifyLine: string | null = null;

/**
 * POST /v1/asks/clarify's answer and when it comes: `#fail` 503, `#late` after 9 s (ask-d3), `#slow` past the page's own wait, else
 * after 0.9 s. A second, different line from the mock's person after a first reading with questions gets that reading's questions
 * reworded ("Over what time?" becomes "By when?", its answers kept but the last), so the page shows kept and set-aside answers.
 * Intent first (Task 9): asked `with_outcome`, the reply also has the outcome question (OUTCOME).
 */
export function mockClarify(request: AskClarifyRequest): Readonly<{ delayMs: number; status: 200 | 503; body: unknown }> {
  const line = request.question_line.trim();
  const delayMs = line.endsWith("#slow") ? CLARIFY_SLOW_MS : line.endsWith("#late") ? CLARIFY_LATE_MS : CLARIFY_MS;
  if (line.endsWith("#fail")) return { delayMs, status: 503, body: { error: "MOCK_FAILURE", message: "MOCK_FAILURE" } };
  const withOutcome = request.with_outcome === true;
  const plain = clarifyReplyOf(line, false, withOutcome);
  if (plain.source !== "AI" || plain.questions.length === 0) return { delayMs, status: 200, body: plain };
  firstClarifyLine ??= line;
  return { delayMs, status: 200, body: line === firstClarifyLine ? plain : clarifyReplyOf(line, true, withOutcome) };
}

/** Final review A9 (c): the API's own clarifying call at Start is bounded at 8 s, retries included (apps/api ask-clarify.ts). */
const START_CLARIFY_DEADLINE_MS = 8_000;
/**
 * Final review A9 (c): the purpose lines a new question's Start takes when the page sent none (step 1's "Just answer it"), as the API's
 * Start asks the clarifying call itself and takes the answers its AI assumed (with the harm mark). A page that came by step 2 (a start
 * check or paths) or sent lines keeps what it sent. `#fail`, and `#late` / `#slow` (past the API's 8 s), give none: the debate runs as
 * sent. The first reading of the clarifying route (read-f1's reworded second reading) is left as it was.
 */
export function mockStartPurposeLines(ask: AskRequest): AskRequest["purpose_lines"] {
  if (ask.purpose_lines !== undefined || ask.start_check !== undefined || ask.start_paths !== undefined) return ask.purpose_lines;
  const line = ask.question_line.trim();
  const delayMs = line.endsWith("#slow") ? CLARIFY_SLOW_MS : line.endsWith("#late") ? CLARIFY_LATE_MS : CLARIFY_MS;
  if (line.endsWith("#fail") || delayMs > START_CLARIFY_DEADLINE_MS) return undefined;
  const reply = clarifyReplyOf(line, false, true);
  if (reply.source !== "AI") return undefined;
  const answers = assumedPurposeAnswersOf(reply);
  return answers.length === 0 ? undefined : { answers, ...((reply as { harm?: boolean }).harm === true ? { harm: true } : {}) };
}

// ---------------------------------------------------------------------------------------------------------------
// The counters, and what the calls before Start add to the usage read
// ---------------------------------------------------------------------------------------------------------------

const counters = { lists: 0, merges: 0, combines: 0, fits: 0 };

/** The calls before Start the mock has made: a new reading of lists, a merge, a combine, a fit (a replayed reading counts none). */
export function startStepCounters(): Readonly<{ lists: number; merges: number; combines: number; fits: number }> {
  return Object.freeze({ ...counters });
}

/**
 * What an AI finished once the page that asked had gone, for the kept question it is of (saved-questions.ts puts it there, as the API
 * does): the lists, the lists put together, or the clarifying questions.
 */
export type MockFinished = Readonly<{ line: string; checkRef?: string; lists?: readonly SignedStartList[]; menu?: SignedStartMenu; clarify?: AskClarifyResponse }>;
let keepFinished: (finished: MockFinished) => void = () => undefined;
export function onMockFinished(keep: (finished: MockFinished) => void): void {
  keepFinished = keep;
}

/** The clarifying questions asked for a line, and a dig's briefs, that the mock still remembers; and how many it wrote in all. */
const remembered = { clarify: new Set<string>(), briefs: new Set<string>() };
const written = { clarifies: 0, briefs: 0 };
export function mockAsksOnce(kind: "clarify" | "briefs", of: string): void {
  if (remembered[kind].has(of)) return;
  remembered[kind].add(of);
  written[kind === "clarify" ? "clarifies" : "briefs"] += 1;
}
export function mockWritten(): Readonly<{ clarifies: number; briefs: number }> {
  return Object.freeze({ ...written });
}
/** As ten minutes later: nothing asked before Start is remembered any more, so the same request asks an AI again. */
export function forgetBeforeStart(): void {
  readings.clear();
  merges.clear();
  remembered.clarify.clear();
  remembered.briefs.clear();
}

/** Made-up: what those calls add to every window of the usage read, in whole percent (they count even without Start). */
export function startStepUsedPercent(): number {
  return 2 * counters.lists + counters.merges + counters.combines + counters.fits;
}

// ---------------------------------------------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------------------------------------------

type Schema = { safeParse(value: unknown): { success: boolean; error?: unknown } };

/**
 * Whether each request is logged. server.ts turns it on unless MOCK_QUIET=1 (only server.ts and check.ts read the environment, the source
 * law's two named local readers, tools/orphan-audit); a test that imports this module alone logs nothing.
 */
let logging = false;

export function setStartStepLogging(on: boolean): void {
  logging = on;
}

function logRequest(path: string, status: number, note = ""): void {
  if (!logging) return;
  process.stderr.write(`[mock] POST ${path} ${String(status)}${note === "" ? "" : ` ${note}`}\n`);
}

function readBody(req: IncomingMessage): Promise<unknown> {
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
      try {
        resolveBody(text.trim() === "" ? null : JSON.parse(text));
      } catch {
        reject(new Error("INVALID_JSON"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, path: string, status: number, body: unknown, schema?: Schema): void {
  let finalStatus = status;
  let finalBody = body;
  if (schema !== undefined && !schema.safeParse(body).success) {
    process.stderr.write(`[mock] RESPONSE FAILED ITS SCHEMA for POST ${path}\n`);
    finalStatus = 500;
    finalBody = { error: "MOCK_RESPONSE_INVALID", message: "The mock built a body that fails the contract schema; see the mock's log." };
  }
  const text = JSON.stringify(finalBody);
  res.writeHead(finalStatus, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    "content-length": String(Buffer.byteLength(text)) });
  res.end(text);
  logRequest(path, finalStatus);
}

const malformed = (res: ServerResponse, path: string): void => {
  sendJson(res, path, 400, { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
};
const gone = (res: ServerResponse): boolean => res.destroyed || res.writableEnded;

function wait(res: ServerResponse, ms: number): Promise<void> {
  return new Promise((done) => {
    const timer = setTimeout(done, ms);
    res.once("close", () => {
      clearTimeout(timer);
      done();
    });
  });
}

/**
 * Plays timed events as an event stream (`event: <name>`, `data: <json>`, a keep-alive comment every 10 s), from `startedAt`: an
 * event whose time has passed (a replayed reading) goes at once, the rest at their times, in order. Each event is the contract's;
 * one that is not ends the stream `none TRANSPORT`. Resolves when the stream ends or the page goes.
 */
function playStream<E extends { event: string; data: unknown }>(res: ServerResponse, path: string, events: readonly Readonly<{ atMs: number; event: E }>[],
  startedAt: number, schema: Schema): Promise<void> {
  return new Promise((done) => {
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" });
    logRequest(path, 200, "(event stream)");
    let finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const beat = setInterval(() => {
      if (!gone(res)) res.write(": keep-alive\n\n");
    }, HEARTBEAT_MS);
    const finish = (): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearInterval(beat);
      done();
    };
    const frame = (event: { event: string; data: unknown }): string => `event: ${event.event}\ndata: ${JSON.stringify(event.data)}\n\n`;
    let index = 0;
    const next = (): void => {
      while (!finished && index < events.length && events[index]!.atMs <= Date.now() - startedAt) {
        const one = events[index]!.event;
        index += 1;
        if (gone(res)) return finish();
        if (!schema.safeParse(one).success) {
          process.stderr.write(`[mock] EVENT FAILED ITS SCHEMA for POST ${path}: ${one.event}\n`);
          res.write(frame({ event: "none", data: { reason: "TRANSPORT" } }));
          res.end(frame({ event: "end", data: { reason: "NONE" } }));
          return finish();
        }
        if (one.event === "end") {
          res.end(frame(one));
          return finish();
        }
        res.write(frame(one));
      }
      if (!finished && index < events.length) timer = setTimeout(next, events[index]!.atMs - (Date.now() - startedAt));
    };
    res.once("close", finish);
    next();
  });
}

/** The lists readings of the mock's life (ask-f9), by plan, version, level, language choice, the posted check and the box material. */
const readings = new Map<string, Readonly<{ startedAt: number; events: readonly Timed[] }>>();
/** Final review A9: the readings under `#checkdown` whose first post already found the check unavailable (the next one reads). */
const checkDowns = new Set<string>();
/** The merges answered (ask-f9 for the merge): by the lists, the menu so far and the answers sent. */
const merges = new Map<string, Readonly<{ late: boolean; answer: StartMergeEvent }>>();

const refusedJson = (res: ServerResponse, path: string, status: 400 | 409, code: string): void => {
  sendJson(res, path, status, { error: code, message: code });
};

type RefRefusal = Readonly<{ status: 400 | 409; code: string }>;
const INVALID: RefRefusal = Object.freeze({ status: 400, code: START_PATHS_INVALID });
const STALE: RefRefusal = Object.freeze({ status: 409, code: START_PATHS_STALE });
/** The real routes' size rule (startLineTooLong): a line past askQuestionMaxBytes() UTF-8 bytes is 400 MALFORMED_REQUEST. */
const tooLong = (line: string): boolean => Buffer.byteLength(line, "utf8") > askQuestionMaxBytes();

/**
 * Fix round 1 (Task 9): a reference read back as the API's assertBound reads it, for the line read at Next and the mock's plan: one the
 * mock never wrote, or of another kind, is INVALID (400); one of another plan, or for another line, is STALE (409). The settings version
 * is not compared here (answer Q8); null: it holds.
 */
function refRefusalOf(ref: string, kind: "check" | "list" | "menu", line: string, plan: StartMockPlan): RefRefusal | null {
  const read = mockStartRefOf(ref);
  if (read === null || read.kind !== kind) return INVALID;
  return read.plan !== plan || read.question !== lineHash(line) ? STALE : null;
}

/**
 * A merge's request as the API's verifyStartMergeRequest reads it, in its order: the check, each list and the menu so far (refRefusalOf);
 * every one of them of the check's settings version, then of one box material (STALE); a list number sent twice, or a late list the
 * menu so far already holds (INVALID). The mock's references carry no content hash, so a list's words are not compared.
 */
function mergeRefusalOf(asked: StartMergeRequest, plan: StartMockPlan): RefRefusal | null {
  const line = asked.question_line;
  const signed = [...asked.lists.map((one) => ({ ref: one.ref, kind: "list" as const })),
    ...(asked.prior_menu === undefined ? [] : [{ ref: asked.prior_menu.ref, kind: "menu" as const }])];
  for (const one of [{ ref: asked.check_ref, kind: "check" as const }, ...signed]) {
    const refused = refRefusalOf(one.ref, one.kind, line, plan);
    if (refused !== null) return refused;
  }
  const version = mockStartRefOf(asked.check_ref)!.version;
  if (signed.some((one) => mockStartRefOf(one.ref)!.version !== version)) return STALE;
  if (new Set(signed.map((one) => boxOfRef(one.ref))).size > 1) return STALE;
  const numbers = asked.lists.map((one) => one.list.list_no);
  if (new Set(numbers).size !== numbers.length) return INVALID;
  const held = new Set(asked.prior_menu === undefined ? [] : startListNosOfMenu(asked.prior_menu.menu));
  return numbers.some((no) => held.has(no)) ? INVALID : null;
}

/**
 * Intent first (Task 9): THE CHECK AT NEXT, its own call (POST /v1/asks/paths/check, StartCheckRequestSchema), as the API's: the
 * question check, the language offer and the signed check, then one end; it writes no list and counts nothing. For a Free person's
 * line (it goes public) `#personal` plays the check's refusal, with the wording in brackets after it as the one offered instead; `#mix`
 * asks for the language first; `#siteupdated` starts its room scene, its 30 s from this post. Else the check (the line's own, signed
 * under the room's version now) and end DONE.
 */
async function checkAtNext(req: IncomingMessage, res: ServerResponse, path: string, plan: StartMockPlan): Promise<void> {
  const parsed = StartCheckRequestSchema.safeParse(await readBody(req).catch(() => undefined));
  if (!parsed.success || tooLong(parsed.data.question_line)) return malformed(res, path);
  const asked = parsed.data;
  const now = Date.now();
  const words = asked.question_language_choice?.original_question_line ?? asked.question_line;
  const played = (event: StartCheckEvent, end: "DONE" | "REFUSED" | "LANGUAGE_CHOICE"): Promise<void> => playStream(res, path,
    [{ atMs: CHECK_MS, event }, { atMs: CHECK_MS, event: { event: "end", data: { reason: end } } }], now, StartCheckEventSchema);
  if (plan === "FREE" && PERSONAL_DETAILS_MARKER.test(words)) {
    return played({ event: "refused", data: { status: 422, body: { ...personalDetailsRefusalOf(words) } } }, "REFUSED");
  }
  if (/#siteupdated/iu.test(words) && roomScene !== "SITEUPDATED") setStartRoomScene("SITEUPDATED", now);
  if (/#mix/iu.test(asked.question_line) && asked.question_language_choice === undefined) {
    const proposed = asked.question_line.replace(/#mix/giu, "").replace(/\s{2,}/gu, " ").trim() || asked.question_line;
    const offer = { check_ref: `mockoffer.${lineHash(asked.question_line)}`, main_language: { ...ENGLISH },
      languages_seen: [{ ...ENGLISH }, { code: "ro", name: "Romanian" }], proposed_question: proposed };
    return played({ event: "language_offer", data: { offer } }, "LANGUAGE_CHOICE");
  }
  return played(checkEventOf(asked.question_line, plan, startSettingsVersion(now)), "DONE");
}

/**
 * The lists ("Show me the paths"; StartListsRequestSchema, intent first Task 9), as the API's: the posted check is read back first (one
 * the mock never wrote, or not a check: 400 START_PATHS_INVALID; another line's or another plan's: 409 START_PATHS_STALE). A Free
 * person's text the writers would read (the line, the box line, each answer's question, answer and brief) saying `#personal` is refused
 * as the check refuses it, with no check first and no wording offered. Else the check echoed, then the lists under the check's version,
 * each signed with the box material; the first list holds one viewpoint that says the first answer back. A question line or box line past
 * askQuestionMaxBytes() is 400 MALFORMED_REQUEST, as the API's.
 */
async function lists(req: IncomingMessage, res: ServerResponse, path: string, plan: StartMockPlan): Promise<void> {
  const parsed = StartListsRequestSchema.safeParse(await readBody(req).catch(() => undefined));
  if (!parsed.success || tooLong(parsed.data.question_line) || tooLong(parsed.data.box_line)) return malformed(res, path);
  const asked = parsed.data;
  const refused = refRefusalOf(asked.check, "check", asked.question_line, plan);
  if (refused !== null) return refusedJson(res, path, refused.status, refused.code);
  const checked = mockStartRefOf(asked.check)!;
  const now = Date.now();
  const read = [asked.question_line, asked.box_line, ...asked.said.answers.flatMap((one) => [one.question, one.answer, ...(one.brief === undefined ? [] : [one.brief])])];
  if (plan === "FREE" && read.some((text) => PERSONAL_DETAILS_MARKER.test(text))) {
    return playStream(res, path, [{ atMs: CHECK_MS, event: { event: "refused", data: { status: 422, body: { ...PERSONAL_DETAILS_REFUSAL } } } },
      { atMs: CHECK_MS, event: { event: "end", data: { reason: "REFUSED" } } }], now, StartListsEventSchema);
  }
  const box = boxHashOf(asked.box_line, asked.said.answers);
  const key = JSON.stringify([plan, checked.version, asked.reading_level, asked.question_language_choice?.choice ?? "-", asked.check, box]);
  // Final review A9 (`#checkdown`): the first post of this reading finds its check unavailable, with no check first, and counts nothing.
  if (/#checkdown/iu.test(asked.question_line) && !readings.has(key) && !checkDowns.has(key)) {
    checkDowns.add(key);
    return playStream(res, path, [{ atMs: CHECK_MS, event: { event: "none", data: { reason: "CHECK_UNAVAILABLE" } } },
      { atMs: CHECK_MS, event: { event: "end", data: { reason: "NONE" } } }], now, StartListsEventSchema);
  }
  let reading = readings.get(key);
  if (reading === undefined) {
    const material: ListsMaterial = { checkRef: asked.check, box, echo: asked.said.answers[0]?.answer ?? null };
    reading = Object.freeze({ startedAt: now, events: listsScriptOf(asked.question_line, plan, checked.version, material) });
    readings.set(key, reading);
    counters.lists += 1;
  }
  const { events, startedAt } = reading;
  await playStream(res, path, events, startedAt, StartListsEventSchema);
  if (res.writableEnded) return;
  // The page went: what the AIs still write waits in the kept question, once the last of it is there.
  const check = events.find((one) => one.event.event === "check")?.event;
  const all = events.flatMap(({ event }) => (event.event === "list" || event.event === "late_list" ? [event.data.list] : []));
  if (check?.event !== "check" || all.length === 0) return;
  setTimeout(() => { keepFinished({ line: asked.question_line, checkRef: check.data.check_ref, lists: all }); },
    Math.max(0, startedAt + events.at(-1)!.atMs - Date.now())).unref();
}

function mergeAnswerOf(request: StartMergeRequest): StartMergeEvent {
  if (request.prior_menu !== undefined && request.prior_menu.menu.revision >= L.menuRevisionsMax) return { event: "none", data: { reason: "NO_LISTS" } };
  const made = mockStartMenu(request.lists, request.prior_menu ?? null);
  return { event: "menu", data: { source: made.source, menu: made.menu } };
}

async function merge(req: IncomingMessage, res: ServerResponse, path: string, plan: StartMockPlan): Promise<void> {
  const parsed = StartMergeRequestSchema.safeParse(await readBody(req).catch(() => undefined));
  if (!parsed.success) return malformed(res, path);
  const asked = parsed.data;
  // Intent first (Task 9, fix round 1): the references read back as the API reads them, before anything is counted.
  const refused = mergeRefusalOf(asked, plan);
  if (refused !== null) return refusedJson(res, path, refused.status, refused.code);
  const key = JSON.stringify([asked.lists.map((one) => one.ref), asked.prior_menu?.ref ?? null, asked.clarify ?? null]);
  let kept = merges.get(key);
  if (kept === undefined) {
    kept = Object.freeze({ late: asked.prior_menu !== undefined, answer: mergeAnswerOf(asked) });
    merges.set(key, kept);
    counters.merges += 1;
  }
  const atMs = kept.late ? LATE_MERGE_MS : MERGE_MS;
  const end: StartMergeEvent = { event: "end", data: { reason: kept.answer.event === "menu" ? "DONE" : "NONE" } };
  const { answer } = kept;
  await playStream(res, path, [{ atMs, event: answer }, { atMs, event: end }], Date.now(), StartMergeEventSchema);
  if (!res.writableEnded && answer.event === "menu") keepFinished({ line: asked.question_line, checkRef: asked.check_ref, menu: answer.data.menu });
}

async function combine(req: IncomingMessage, res: ServerResponse, path: string, plan: StartMockPlan): Promise<void> {
  const parsed = StartCombineRequestSchema.safeParse(await readBody(req).catch(() => undefined));
  if (!parsed.success) return malformed(res, path);
  // Fix round 1 (Task 9): on the menu, its check read back as the API's combine reads it (a dig's points carry none).
  const context = parsed.data.context;
  const refused = context.kind === "MENU" ? refRefusalOf(context.check_ref, "check", context.question_line, plan) : null;
  if (refused !== null) return refusedJson(res, path, refused.status, refused.code);
  counters.combines += 1;
  await wait(res, COMBINE_MS);
  if (!gone(res)) sendJson(res, path, 200, mockStartCombine(parsed.data, plan), StartCombineResponseSchema);
}

async function fit(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  const parsed = StartFitRequestSchema.safeParse(await readBody(req).catch(() => undefined));
  if (!parsed.success) return malformed(res, path);
  counters.fits += 1;
  await wait(res, FIT_MS);
  if (!gone(res)) sendJson(res, path, 200, mockStartFit(parsed.data), StartFitResponseSchema);
}

async function clarify(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  const parsed = AskClarifyRequestSchema.safeParse(await readBody(req).catch(() => undefined));
  if (!parsed.success) return malformed(res, path);
  const reply = mockClarify(parsed.data);
  mockAsksOnce("clarify", parsed.data.question_line);
  await wait(res, reply.delayMs);
  if (gone(res)) {
    if (reply.status === 200) keepFinished({ line: parsed.data.question_line, clarify: reply.body as AskClarifyResponse });
    return;
  }
  sendJson(res, path, reply.status, reply.body, reply.status === 200 ? AskClarifyResponseSchema : undefined);
}

/**
 * The step's routes: POST /v1/asks/clarify, …/paths/check, …/paths/lists, …/paths/merge, …/paths/combine and …/paths/fit, for the mock's person on
 * `context.plan`. True when the route was one of them (answered, or refused 400); false for anything else, which server.ts answers.
 * Resolves once the answer is sent, the stream has ended, or the page has gone.
 */
export async function routeStartStep(req: IncomingMessage, res: ServerResponse, path: string, method: string,
  context: Readonly<{ plan: StartMockPlan }> = { plan: "PLUS" }): Promise<boolean> {
  if (method !== "POST") return false;
  if (path === "/v1/asks/clarify") await clarify(req, res, path);
  else if (path === "/v1/asks/paths/check") await checkAtNext(req, res, path, context.plan);
  else if (path === "/v1/asks/paths/lists") await lists(req, res, path, context.plan);
  else if (path === "/v1/asks/paths/merge") await merge(req, res, path, context.plan);
  else if (path === "/v1/asks/paths/combine") await combine(req, res, path, context.plan);
  else if (path === "/v1/asks/paths/fit") await fit(req, res, path);
  else return false;
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// The startup check (server.ts): every body this module can send passes its contract schema
// ---------------------------------------------------------------------------------------------------------------

/** Checks every scene's check, streams, menus, combine, fit, clarify reply and room part; throws MOCK_SEED_INVALID on the first bad one. */
export function startStepSelfCheck(): number {
  let count = 0;
  const check = (label: string, schema: Schema, body: unknown): void => {
    const result = schema.safeParse(body);
    if (!result.success) throw new Error(`MOCK_SEED_INVALID: ${label} does not pass its contract schema:\n${JSON.stringify(result.error, null, 2)}`);
    count += 1;
  };
  const question = "Should towns close their centres to cars at weekends?";
  for (const plan of ["PLUS", "FREE"] as const) {
    for (const depth of [1, 2]) {
      for (const narrowed of [false, true]) check(`start_step (${plan}, depth ${String(depth)}, narrowed ${String(narrowed)})`, StartStepRoomSchema, roomPartOf(plan, depth, narrowed));
    }
    for (const scene of ["", " #slowpaths", " #failpaths", " #fewpaths"]) {
      check(`check (${plan}${scene})`, StartCheckEventSchema, checkEventOf(`${question}${scene}`, plan, MOCK_SETTINGS_VERSION));
      // Intent first (Task 9): the lists as "Show me the paths" reads them, the first answer said back, a long one cut.
      const checkRef = checkEventOf(`${question}${scene}`, plan, MOCK_SETTINGS_VERSION).data.check_ref;
      for (const echo of ["To decide how to vote", `To ${"really ".repeat(16)}decide`]) {
        const said = listsScriptOf(`${question}${scene}`, plan, MOCK_SETTINGS_VERSION, { checkRef, box: boxHashOf(question, []), echo });
        for (const one of said) check(`lists (${plan}${scene}, said) ${one.event.event}`, StartListsEventSchema, one.event);
        const lists = said.flatMap((one) => (one.event.event === "list" ? [one.event.data.list] : []));
        if (lists.length > 0) check(`merge (${plan}${scene}, said)`, SignedStartMenuSchema, mockStartMenu(lists, null).menu);
      }
      const script = listsScriptOf(`${question}${scene}`, plan, MOCK_SETTINGS_VERSION);
      for (const one of script) check(`lists (${plan}${scene}) ${one.event.event}`, StartListsEventSchema, one.event);
      const inByCut = script.flatMap((one) => (one.event.event === "list" ? [one.event.data.list] : []));
      if (inByCut.length === 0) continue;
      let menu = mockStartMenu(inByCut, null).menu;
      check(`merge (${plan}${scene})`, SignedStartMenuSchema, menu);
      for (const one of script) {
        if (one.event.event !== "late_list") continue;
        menu = mockStartMenu([one.event.data.list], menu).menu;
        check(`late merge (${plan}${scene}) revision ${String(menu.menu.revision)}`, SignedStartMenuSchema, menu);
      }
      const members = menu.menu.paths.slice(0, 2).map((path) => ({ viewpoint_id: path.viewpoint_ids[0]!, pick_no: null, title: path.title, question: path.question }));
      if (members.length === 2) {
        const context = { kind: "MENU" as const, question_line: question, check_ref: checkRef, menu_id: menu.menu.menu_id };
        check(`combine (${plan}${scene})`, StartCombineResponseSchema, mockStartCombine({ context, reading_level: "plain", members }, plan));
      }
      check(`fit (${plan}${scene})`, StartFitResponseSchema, mockStartFit({ question_line: question, check_ref: checkRef, reading_level: "plain",
        own_text: "The cost would fall on the shops.", paths: menu.menu.paths.slice(0, 7).map((path) => ({ key: path.path_ref, title: path.title, question: path.question })) }));
    }
  }
  for (const end of ["", " #none", " #purposeonly", " #nopurpose", " #noread", " #thing"]) {
    for (const reworded of [false, true]) {
      for (const withOutcome of [false, true]) {
        check(`clarify (${end || "default"}, reworded ${String(reworded)}, outcome ${String(withOutcome)})`, AskClarifyResponseSchema,
          clarifyReplyOf(`${question}${end}`, reworded, withOutcome));
      }
    }
  }
  return count;
}
