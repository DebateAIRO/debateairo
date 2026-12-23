/*
 * The new dig model and the money rule in the mock's seeded debates (plan 2026-10-30-dig-model-revision.md, task W2-7; owner
 * answers of 30-31 Oct). The shapes are the contract's (packages/contract/src/web.ts); every text here is MADE UP.
 *
 * The dig trail, three levels down from the first debate (1111, level 0):
 *   - 8888 (level 1) dug 1111's path n-renew from an AI suggestion chosen as it was: READY rewrite, no verdict.
 *   - d100 (level 1) dug 1111's path n-mix with the person's own view and their edit of a suggestion: READY rewrite with
 *     the verdict "helped this path and the main question".
 *   - d200 (level 2) dug 8888's path n-renew with the person's own view: READY rewrite with "did not help this path"; so
 *     1111's n-renew (the path 8888 dug) is marked "a dig further down changed part of this".
 *   - d300 (level 3) dug d200's path n-nuclear from an AI suggestion: its rewrite is still WRITING.
 *   - d400 (level 1, task W4-6) dug 1111's path n-nuclear: its rewrite FAILED (the path keeps its text).
 *   - d500 (level 1, task W4-6) dug 1111's path n-smr: its rewrite is READY but changed nothing ("no change").
 * So the first debate's map shows all four states of draft 5.5: rewritten, rewriting (on d200), failed and no change.
 * Every dig keeps its points and its answer text (owner Q-D13); only its story is dropped. The mock's stories stay, but
 * since task W4-6 the website never reads a dig's story: a dig's map is drawn from its rewrite's own paths.
 *
 * The deepest level (task W3-4): a dig at level 10 (DIG_LEVEL_MAX), hung under d300 for the click-test of the "deepest
 * level" line. The six digs between levels 3 and 10 are NOT seeded: only its own answer says level 10, so its map offers
 * no dig anywhere. A dig the page sends from any other debate gets its parent's level + 1, and past 10 a 409 DIG_TOO_DEEP.
 *
 * The money rule: a paused debate (the month wall; Continue once the month resets) and a usage read that says running work
 * borrowed from tomorrow's allowance (switch usage=BORROWED).
 */
import type { AnswerDig, AnswerMainAnswer, AnswerPathRewrites, DugPick, MainAnswerVersion, PathRewrite, UsageBorrow } from "../../packages/contract/src/web.js";
import type { DugCard, OpenNow } from "../../packages/contract/src/dig-result.js";

/** A finished rewrite (the checker passed it): it carries the path's new text. */
type ReadyRewrite = Extract<PathRewrite, { state: "READY" }>;

export const DIG_RUNS = Object.freeze({
  root: "11111111-1111-4111-8111-111111111111",
  levelOne: "88888888-8888-4888-8888-888888888888",
  ownView: "d1000000-0000-4000-8000-000000000001",
  levelTwo: "d2000000-0000-4000-8000-000000000002",
  levelThree: "d3000000-0000-4000-8000-000000000003",
  /** Task W4-6: a dig whose rewrite failed, and one whose rewrite changed nothing. */
  failed: "d4000000-0000-4000-8000-000000000004",
  noChange: "d5000000-0000-4000-8000-000000000005"
});
/** A debate whose planned AI calls and searches paused at the month wall. */
export const RUN_PAUSED = "e1000000-0000-4000-8000-000000000001";

/** When each seeded dig finished (its run settled); the mock's runs settle at these moments. */
export const DIG_FINISHED_AT = Object.freeze({
  levelOne: "2026-10-29T08:12:00.000Z",
  ownView: "2026-10-29T10:20:00.000Z",
  levelTwo: "2026-10-30T09:15:00.000Z",
  levelThree: "2026-10-30T15:40:00.000Z",
  failed: "2026-10-30T12:00:00.000Z",
  noChange: "2026-10-30T12:30:00.000Z"
});

/** The dig's own paths (every mock answer is the same debate, so every dig has these four), with the rewrite's lines. */
const STORAGE_DIG_PATHS = [
  { position_ref: "n-mix", line: "Batteries for the hours, plus a firm back-up for windless weeks, cover the grid at a cost most countries can carry.", fate: "HELD_UP" },
  { position_ref: "n-renew", line: "Batteries and power lines alone can already cover several windless days.", fate: "FELL" },
  { position_ref: "n-nuclear", line: "Only firm plants such as nuclear can carry a windless week.", fate: "PARTLY_HELD" },
  { position_ref: "n-smr", line: "Storage lasting whole weeks will be cheap within a few years.", fate: "SET_ASIDE" }
] as const;

const PICK_STORAGE: DugPick = {
  kind: "CONTRADICTING", place: "p:n-renew-storage", by: "AI_SUGGESTION",
  text: "Can batteries and power lines really cover several windless days at an acceptable cost?"
};
const PICK_OWN_BACKUP: DugPick = {
  kind: "OWN_VIEW", place: "path:n-mix", by: "PERSON_OWN_VIEW",
  text: "Keeping some old gas plants as a back-up for winter might be cheaper than building new nuclear."
};
const PICK_EDITED_LAND: DugPick = {
  kind: "UNDOCUMENTED", place: "p:n-mix-land", by: "PERSON_EDITED",
  text: "Nuclear needs less land than wind or solar: does that matter in a small, crowded country like mine?"
};
const PICK_OWN_HYDRO: DugPick = {
  kind: "OWN_VIEW", place: "path:n-renew", by: "PERSON_OWN_VIEW",
  text: "Pumped hydro in the mountains could carry a windless week."
};
const PICK_BUILD_TIMES: DugPick = {
  kind: "HELPS_MAIN_QUESTION", place: "path:n-nuclear", by: "AI_SUGGESTION",
  text: "Were reactors built faster outside Europe and North America, and could that be repeated here?"
};

const REWRITE_LEVEL_ONE: ReadyRewrite = {
  rewrite_id: "rw-8888-n-renew", dig_run_id: DIG_RUNS.levelOne, dig_level: 1, dig_finished_at: DIG_FINISHED_AT.levelOne,
  state: "READY", rewritten_at: "2026-10-29T08:14:30.000Z", changed: true,
  text: {
    line: "Only renewables and storage: partly held. It is the cheapest and fastest way to add clean power, but batteries cover hours, not the several windless days a winter can bring.",
    summary: "Cheapest and fastest to build; storage that lasts several days is not yet affordable.",
    fate: "PARTLY_HELD"
  },
  what_changed: [
    "The dig found that today's batteries cover hours, not several windless days, so the claim this path rested on did not hold.",
    "It left open whether storage lasting whole weeks will become cheap."
  ],
  fate_before: "PARTLY_HELD", view: null, dig_paths: [...STORAGE_DIG_PATHS],
  // What the dig gave back (the v4 writer): something settled, and a narrower point still open under this path: NARROWED.
  result: "NARROWED",
  // It rests on points that cite checked sources.
  basis: "SOURCES",
  settled: "Today's batteries carry a grid for hours, not for the several windless days a winter can bring.",
  still_open: {
    text: "Whether storage lasting whole weeks will become cheap within the next ten years.",
    would_settle: "Published prices of storage plants that already run a grid for a week or more."
  }
};

const REWRITE_OWN_VIEW: ReadyRewrite = {
  rewrite_id: "rw-d100-n-mix", dig_run_id: DIG_RUNS.ownView, dig_level: 1, dig_finished_at: DIG_FINISHED_AT.ownView,
  state: "READY", rewritten_at: "2026-10-29T10:23:00.000Z", changed: true,
  text: {
    line: "Mostly renewables, plus some firm power: held up. Keeping some existing plants as a winter back-up can be cheaper than building new nuclear, so new nuclear is one choice among several.",
    summary: "Wind and sun first; firm power for winter from existing plants or some new nuclear.",
    fate: "HELD_UP"
  },
  what_changed: [
    "The dig found that keeping some existing plants as a back-up costs less than building new firm power, so new nuclear is no longer the only firm choice here.",
    "Land use mattered only for the smallest, most crowded countries."
  ],
  fate_before: "HELD_UP",
  // What the dig gave back: settled, nothing narrower left open.
  result: "SETTLED",
  // Settled by reasoning alone, nothing looked up: the page says so.
  basis: "REASONING",
  settled: "Keeping some existing plants as a winter back-up costs less than building new firm power, so new nuclear is one choice among several.",
  view: {
    outcome: "HELPED", scope: "MAIN_QUESTION",
    reason: "The back-up you named turned out to be the cheaper way to cover winter, which changes how much new nuclear the answer needs.",
    own_words: [PICK_OWN_BACKUP.text, PICK_EDITED_LAND.text]
  },
  dig_paths: [
    { position_ref: "n-mix", line: "Keep some existing plants as a winter back-up while wind and sun grow.", fate: "HELD_UP" },
    { position_ref: "n-renew", line: "Build only renewables and storage, and close every old plant.", fate: "PARTLY_HELD" },
    { position_ref: "n-nuclear", line: "Build new nuclear as the winter back-up.", fate: "FELL" },
    { position_ref: "n-smr", line: "Small reactors on old coal sites.", fate: "SET_ASIDE" }
  ]
};

const REWRITE_LEVEL_TWO: ReadyRewrite = {
  rewrite_id: "rw-d200-n-renew", dig_run_id: DIG_RUNS.levelTwo, dig_level: 2, dig_finished_at: DIG_FINISHED_AT.levelTwo,
  state: "READY", rewritten_at: "2026-10-30T09:18:00.000Z", changed: true,
  text: {
    line: "Batteries and power lines alone can already cover several windless days: did not hold. Pumped hydro helps where there are mountains, but only a few countries have enough of it.",
    summary: "Batteries cover hours; pumped hydro covers days only in a few countries.",
    fate: "FELL"
  },
  what_changed: ["The dig found that pumped hydro can carry a few windless days, but only in countries with large mountain reservoirs."],
  fate_before: "FELL",
  view: {
    outcome: "DID_NOT_HELP", scope: "PATH",
    reason: "Pumped hydro covers a windless week only where large reservoirs already exist, which most countries in the question lack.",
    own_words: [PICK_OWN_HYDRO.text]
  },
  dig_paths: [
    { position_ref: "n-mix", line: "Pumped hydro plus batteries, where the mountains allow it.", fate: "PARTLY_HELD" },
    { position_ref: "n-renew", line: "Pumped hydro can carry a windless week anywhere.", fate: "FELL" },
    { position_ref: "n-nuclear", line: "Firm plants are still needed where there are no mountains.", fate: "HELD_UP" },
    { position_ref: "n-smr", line: "New reservoirs can be built in time.", fate: "SET_ASIDE" }
  ]
};

const PICK_BUILD_RECORD: DugPick = {
  kind: "CONTRADICTING", place: "p:n-nuclear-build", by: "AI_SUGGESTION",
  text: "Did any reactor in Europe or North America finish on time and on budget since 2005?"
};
const PICK_SMR_COST: DugPick = {
  kind: "NEEDS_MORE_WEB", place: "path:n-smr", by: "AI_SUGGESTION",
  text: "Is there any published cost for a small modular reactor that is already running?"
};

/** Task W4-6: the dig ran, but its rewrite failed twice: the path keeps its text; the report reads the dig directly. */
const REWRITE_FAILED: PathRewrite = {
  rewrite_id: "rw-d400-n-nuclear", dig_run_id: DIG_RUNS.failed, dig_level: 1, dig_finished_at: DIG_FINISHED_AT.failed,
  state: "FAILED", failed_at: "2026-10-30T12:04:00.000Z"
};

/** Task W4-6: the dig found nothing that changes the path; its "what the dig changed" sentence is still shown. */
const REWRITE_NO_CHANGE: ReadyRewrite = {
  rewrite_id: "rw-d500-n-smr", dig_run_id: DIG_RUNS.noChange, dig_level: 1, dig_finished_at: DIG_FINISHED_AT.noChange,
  state: "READY", rewritten_at: "2026-10-30T12:33:00.000Z", changed: false,
  text: {
    line: "Wait for small modular reactors: set aside. None is running commercially in Europe or North America yet, so their cost could not be weighed.",
    summary: "Too early to weigh: no small reactor is running commercially here yet.",
    fate: "SET_ASIDE"
  },
  what_changed: ["The dig found no published cost for a small reactor already running, so the path stays as it was."],
  fate_before: "SET_ASIDE", view: null,
  // What the dig gave back: nothing settled, nothing narrower open, the path's words did not move: UNMOVED ("Nothing moved").
  result: "UNMOVED",
  basis: "REASONING",
  dig_paths: [
    { position_ref: "n-mix", line: "Build what works today, and keep a place for small reactors later.", fate: "HELD_UP" },
    { position_ref: "n-renew", line: "Small reactors will not be needed at all.", fate: "PARTLY_HELD" },
    { position_ref: "n-nuclear", line: "Build large reactors now and small ones later.", fate: "FELL" },
    { position_ref: "n-smr", line: "Small reactors will be cheap within a decade.", fate: "SET_ASIDE" }
  ]
};

const REWRITE_LEVEL_THREE: PathRewrite = {
  rewrite_id: "rw-d300-n-nuclear", dig_run_id: DIG_RUNS.levelThree, dig_level: 3, dig_finished_at: DIG_FINISHED_AT.levelThree,
  state: "WRITING"
};

/** `Answer.path_rewrites` per seeded run (absent: no dig has touched that debate's paths). */
export const PATH_REWRITES: Readonly<Record<string, AnswerPathRewrites>> = Object.freeze({
  // The first debate: three paths rewritten since its report (version 1, closed 28 Oct), two of them changed; n-renew also changed further down.
  [DIG_RUNS.root]: {
    paths: [
      { position_ref: "n-mix", current: REWRITE_OWN_VIEW.text, history: [REWRITE_OWN_VIEW] },
      { position_ref: "n-renew", current: REWRITE_LEVEL_ONE.text, history: [REWRITE_LEVEL_ONE], changed_below: true },
      // Task W4-6: a failed rewrite (no text: the path keeps its own), which is not counted, and one that changed nothing, which is:
      // the server counts every finished rewrite since the report (packages/serve path-rewrites.ts), a confirmation too.
      { position_ref: "n-nuclear", current: null, history: [REWRITE_FAILED] },
      { position_ref: "n-smr", current: REWRITE_NO_CHANGE.text, history: [REWRITE_NO_CHANGE] }
    ],
    changed_since: { count: 3, since_report_version: 1 }
  },
  [DIG_RUNS.levelOne]: {
    paths: [{ position_ref: "n-renew", current: REWRITE_LEVEL_TWO.text, history: [REWRITE_LEVEL_TWO] }],
    changed_since: { count: 1, since_report_version: null }
  },
  [DIG_RUNS.levelTwo]: {
    paths: [{ position_ref: "n-nuclear", current: null, history: [REWRITE_LEVEL_THREE] }],
    changed_since: { count: 0, since_report_version: null }
  }
});

/** `Answer.dig` per seeded dig: what it dug and its rewrite of the parent path. */
export const DIG_ANSWERS: Readonly<Record<string, AnswerDig>> = Object.freeze({
  [DIG_RUNS.levelOne]: {
    parent_run_id: DIG_RUNS.root, position_ref: "n-renew", places: ["p:n-renew-storage"], level: 1, picks: [PICK_STORAGE], rewrite: REWRITE_LEVEL_ONE
  },
  [DIG_RUNS.ownView]: {
    parent_run_id: DIG_RUNS.root, position_ref: "n-mix", places: ["path:n-mix", "p:n-mix-land"], level: 1,
    picks: [PICK_OWN_BACKUP, PICK_EDITED_LAND], rewrite: REWRITE_OWN_VIEW
  },
  [DIG_RUNS.levelTwo]: {
    parent_run_id: DIG_RUNS.levelOne, position_ref: "n-renew", places: ["path:n-renew"], level: 2, picks: [PICK_OWN_HYDRO], rewrite: REWRITE_LEVEL_TWO
  },
  [DIG_RUNS.levelThree]: {
    parent_run_id: DIG_RUNS.levelTwo, position_ref: "n-nuclear", places: ["path:n-nuclear"], level: 3, picks: [PICK_BUILD_TIMES], rewrite: REWRITE_LEVEL_THREE
  },
  [DIG_RUNS.failed]: {
    parent_run_id: DIG_RUNS.root, position_ref: "n-nuclear", places: ["p:n-nuclear-build"], level: 1, picks: [PICK_BUILD_RECORD], rewrite: REWRITE_FAILED
  },
  [DIG_RUNS.noChange]: {
    parent_run_id: DIG_RUNS.root, position_ref: "n-smr", places: ["path:n-smr"], level: 1, picks: [PICK_SMR_COST], rewrite: REWRITE_NO_CHANGE
  }
});

/** The seeded digs beyond 8888 (which server.ts already seeds): their question line and when they ran. */
export const SEEDED_NEW_DIGS = Object.freeze([
  {
    runRef: DIG_RUNS.ownView, answerId: "aaaad100-0000-4000-8000-000000000001", seq: 9, mode: "quick" as const,
    question: "Would keeping some old plants as a winter back-up be cheaper than new nuclear, and does land use matter in a small country?",
    askedAt: "2026-10-29T10:05:00.000Z", settledAt: DIG_FINISHED_AT.ownView
  },
  {
    runRef: DIG_RUNS.levelTwo, answerId: "aaaad200-0000-4000-8000-000000000002", seq: 10, mode: "quick" as const,
    question: "Could pumped hydro in the mountains carry a windless week?",
    askedAt: "2026-10-30T09:00:00.000Z", settledAt: DIG_FINISHED_AT.levelTwo
  },
  {
    runRef: DIG_RUNS.levelThree, answerId: "aaaad300-0000-4000-8000-000000000003", seq: 11, mode: "thorough" as const,
    question: "Were reactors built faster outside Europe and North America, and could that be repeated here?",
    askedAt: "2026-10-30T15:10:00.000Z", settledAt: DIG_FINISHED_AT.levelThree
  },
  {
    runRef: DIG_RUNS.failed, answerId: "aaaad400-0000-4000-8000-000000000004", seq: 14, mode: "quick" as const,
    question: "Did any reactor in Europe or North America finish on time and on budget since 2005?",
    askedAt: "2026-10-30T11:40:00.000Z", settledAt: DIG_FINISHED_AT.failed
  },
  {
    runRef: DIG_RUNS.noChange, answerId: "aaaad500-0000-4000-8000-000000000005", seq: 15, mode: "quick" as const,
    question: "Is there any published cost for a small modular reactor that is already running?",
    askedAt: "2026-10-30T12:10:00.000Z", settledAt: DIG_FINISHED_AT.noChange
  }
]);

/**
 * V4 screen review (owner picks 3 Nov 2026), dig-f1: the first debate's main answer, rewritten after its digs changed its
 * paths (decision 3 of 31 Oct). For the click-test the mock plays one more rewrite: for the first `writingSeconds` after
 * it starts (switch MOCK_MAIN_ANSWER_SECONDS, 45 by default) the newest change is still being written into it (version 1
 * stands, `writing`), then version 2 is the current one. The map shows it without a reload, as news at the question.
 */
const MAIN_ANSWER_ONE: MainAnswerVersion = {
  version: 1, updated_at: "2026-10-29T08:20:00.000Z", trigger: "PATH_REWRITE", position_ref: "n-renew",
  segments: [{ text: "Mostly renewables, with some firm power kept for long windless spells; storage covers hours, not weeks." }],
  // What moved in the answer because of the dig (answer-update v1).
  moved: "The answer now keeps some firm power for windless weeks, because batteries were found to cover hours, not days."
};
const MAIN_ANSWER_TWO: MainAnswerVersion = {
  version: 2, updated_at: "2026-10-29T10:30:00.000Z", trigger: "PATH_REWRITE", position_ref: "n-mix",
  segments: [{ text: "Mostly renewables, with some existing plants kept as a winter back-up while wind and sun grow; storage covers hours, not weeks." }],
  moved: "The firm power for winter can now come from existing plants kept as a back-up, so new nuclear is no longer the only choice."
};

/**
 * The first debate's "what would change the answer now" (`Answer.open_now`, worked out by the API at each read from what its answer
 * serves): the narrower point 8888's dig left open under n-renew, then the cards under the main question nobody dug (its two objections
 * and what would change the answer, as seed.ts writes them). No dig took a card under its main question, so `dug_cards` is absent.
 */
export function rootOpenNow(objections: readonly string[], change: string): OpenNow {
  return [
    { kind: "STILL_OPEN", text: REWRITE_LEVEL_ONE.still_open!.text, would_settle: REWRITE_LEVEL_ONE.still_open!.would_settle, under: "n-renew", place: "open:n-renew" },
    ...objections.map((text, index) => ({ kind: "CARD" as const, place: `o:${String(index)}`, text })),
    { kind: "CARD", place: "w", text: change }
  ];
}
export type { DugCard };

/** The first debate's main answer at `nowMs`: still being rewritten until `readyAtMs`, then with its newest version. */
export function mainAnswerAt(nowMs: number, readyAtMs: number): AnswerMainAnswer {
  return nowMs < readyAtMs
    ? { current: MAIN_ANSWER_ONE, history: [MAIN_ANSWER_ONE], writing: true }
    : { current: MAIN_ANSWER_TWO, history: [MAIN_ANSWER_ONE, MAIN_ANSWER_TWO] };
}

/** The month pause of RUN_PAUSED: until the next month starts; `canContinue` once the mock plays the new month. */
export function monthPause(nextMonthStartsAt: string, canContinue: boolean): { until: string; can_continue: boolean } {
  return { until: nextMonthStartsAt, can_continue: canContinue };
}

/** The usage read's borrow notice (switch usage=BORROWED): finishing the running debate used 4% of tomorrow's allowance. */
export function borrowNotice(runRef: string, tomorrowStartsAt: string): UsageBorrow {
  return { scope: "PERSON_DAY", run_ref: runRef, percent: 4, next_window_starts_at: tomorrowStartsAt };
}

/**
 * Task W3-4: a dig at the deepest level (10), for the click-test of the "deepest level" line. Its parent is d300 (level 3);
 * the levels in between are not seeded, so only this answer's own `dig` says 10. It rewrote nothing yet (its rewrite is
 * null): what the page shows of it is that nothing more can be dug from its map.
 */
export const DEEPEST_DIG = Object.freeze({
  runRef: "d1000000-0000-4000-8000-000000000010",
  answerId: "aaaad110-0000-4000-8000-000000000010",
  seq: 13,
  mode: "quick" as const,
  question: "Could reactors in my country be built in seven years, if the first ones were?",
  askedAt: "2026-10-30T16:00:00.000Z",
  settledAt: "2026-10-30T16:20:00.000Z",
  dig: {
    parent_run_id: DIG_RUNS.levelThree, position_ref: "n-nuclear", places: ["path:n-nuclear"], level: 10, picks: [], rewrite: null
  } satisfies AnswerDig
});

/** The Arabic debate of the click-test (print, and the PDF's plain refusal): only its question and its report are in Arabic. */
export const ARABIC_RUN = Object.freeze({
  runRef: "a2000000-0000-4000-8000-000000000001",
  answerId: "aaaaa200-0000-4000-8000-000000000001",
  question: "هل ينبغي للدول بناء محطات نووية جديدة أم توجيه المال إلى الطاقة المتجددة والتخزين؟"
});

/** One closing of an investigation, as the stand-in keeps it (server.ts). */
export type MockClosing = Readonly<{ report_version: number; closed_at: string; report: "WRITING" | "READY" | "FAILED" }>;

/** What a report version is given at the read beside its own text: the end game, or else the advice line. */
export type MockReportHolds = Readonly<{ end_game?: unknown; advice_line?: unknown }>;
export function reportHoldsOf(from: MockReportHolds): Record<string, unknown> {
  return from.end_game !== undefined ? { end_game: structuredClone(from.end_game) } : from.advice_line === true ? { advice_line: true } : {};
}

/**
 * One closing as `GET /v1/runs/{id}/investigation` serves it (server.ts investigationReports): being written, failed, or the finished
 * version, made from what its debate holds. A debate whose answer is the thing the person asked for has it on each finished version, one with
 * the advice line has that; never both.
 */
export function servedReportVersion(closing: MockClosing, debate: Readonly<{ free: boolean; arabic: boolean }> & MockReportHolds): Record<string, unknown> {
  const fields = { report_version: closing.report_version, closed_at: closing.closed_at };
  if (closing.report === "WRITING") return { ...fields, state: "WRITING", waiting_for_digs: 0 };
  if (closing.report === "FAILED") return { ...fields, state: "FAILED", written_at: closing.closed_at };
  return reportVersionBody({ version: closing.report_version, closedAt: closing.closed_at, writtenAt: closing.closed_at, free: debate.free, arabic: debate.arabic,
    ...reportHoldsOf(debate) });
}

/**
 * A finished report version, as `GET /v1/runs/{id}/investigation` serves it (R22 W5-1, decision 17): made-up words, with the tree of paths the PDF
 * prints. Free has no sources, as it never searches.
 */
export function reportVersionBody(input: Readonly<{ version: number; closedAt: string; writtenAt: string; free?: boolean; arabic?: boolean }> & MockReportHolds): Record<string, unknown> {
  // Last, as the contract has them.
  const holds = reportHoldsOf(input);
  const base = { report_version: input.version, closed_at: input.closedAt, state: "READY", written_at: input.writtenAt, shortened: false };
  if (input.arabic === true) {
    return {
      ...base,
      answer: { segments: [`الإصدار ${String(input.version)}: الأفضل في معظم البلدان هو الطاقة المتجددة أولًا، مع مصدر طاقة ثابت لأسابيع الشتاء الخالية من الرياح.`] },
      story: {
        short_answer: "الطاقة المتجددة أولًا، مع مصدر ثابت لأسابيع الشتاء.",
        what_would_change: "تخزين طويل الأمد يغطي أسبوعًا كاملًا بلا رياح بكلفة مقبولة.",
        how_it_went: [],
        still_open: ["ما إذا كانت البطاريات ستغطي أيامًا عدة بلا رياح."]
      },
      sources: [],
      paths: [{ line: "الطاقة المتجددة أولًا مع مصدر ثابت: صمد هذا الرأي.", summary: "تبقى الأرخص والأسرع، لكنها تحتاج إلى دعم في الشتاء.", fate: "HELD_UP", level: 0 }],
      ...holds
    };
  }
  return {
    ...base,
    answer: { segments: [
      `Version ${String(input.version)}: for most countries, mostly renewables with some firm power for windless winter weeks. Keeping some existing plants as a back-up looks cheaper than building new nuclear for that job.`,
      "Long-lasting storage at an acceptable cost would change this."
    ] },
    story: {
      short_answer: "Mostly renewables, with some firm power for windless winter weeks.",
      what_would_change: "Storage that carries a whole windless week at an acceptable cost.",
      how_it_went: [{ dig_run_id: DIG_RUNS.ownView, paragraph: "A dig looked at keeping old plants as a winter back-up. It found this can be cheaper than new nuclear, so the answer now needs less new nuclear." }],
      still_open: ["Whether batteries and power lines can cover several windless days.", "How much this changes for a small, crowded country."]
    },
    sources: input.free === true ? [] : [{
      site: "power-systems.example", title: "Firm power in grids with high shares of wind and sun", quote: "A made-up line this page was found to hold.",
      line: "A made-up study of what firm power adds to a grid with much wind and sun.", link: "https://power-systems.example/firm-power"
    }],
    paths: [
      { line: "Mostly renewables, plus some firm power: held up.", summary: "Keeping some existing plants as a winter back-up can be cheaper than building new nuclear.", fate: "HELD_UP", level: 0, points: [
        { text: "Wind and sun are the cheapest new power in most places.", trust: "SURE", side: "for", sources: input.free === true ? [] : [0] },
        { text: "Small towns and small countries were barely studied.", trust: "STILL_ARGUED", side: "against", sources: [] }
      ] },
      { line: "Nuclear first: did not hold.", summary: "It is clean and firm, but it takes too long and costs too much to lead.", fate: "FELL", level: 0 },
      { line: "Keep some existing plants as a winter back-up while wind and sun grow.", summary: null, fate: "HELD_UP", level: 1, dig: {
        picks: ["Keeping some old gas plants as a back-up for winter might be cheaper than building new nuclear."],
        own_words: ["Keeping some old gas plants as a back-up for winter might be cheaper than building new nuclear."],
        view: { outcome: "HELPED", reason: "The back-up you named turned out to be the cheaper way to cover winter." },
        changed: ["The path now says a winter back-up can stand in for much of the new nuclear."]
      } }
    ],
    ...holds
  };
}
