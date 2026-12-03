/*
 * The web search, dig suggestion and investigation shapes the mock serves (Perplexity plan 2026-10-30, tasks W1-7, W2-6).
 *
 * Task W1-6 merged (76e935bbd), so every schema here now COMES FROM the contract (packages/contract/src/web.ts and the
 * node, answer, room and ask schemas in packages/contract/src/index.ts); W2-6 replaced the copies W1-7 made while the two
 * lanes ran side by side. The "Draft…" names stay so the rest of the mock and its test read as before; a later lane may
 * rename them. Two small schemas stay here because the contract holds their rules inside larger ones: the node's two web
 * fields on their own (required here, so the seed always states them), and the room read's and room query's web parts.
 *
 * How the mock serves them (server.ts): a reply that carries these fields is sent WITH them when the contract's own schema
 * accepts them, which it now does; the strip functions below (the fields held back) stay as the fallback for a mock run
 * against an older contract (MOCK_ENGINE_DIR). The full body is also readable at /__mock/draft/<the same /v1 path>.
 *
 * Owner rulings this follows (OWNER-ANSWERS-2026-10-29.md, "Perplexity design round" to the end): quotes of at most 120
 * characters cut at a word edge, each with reader 1's one line in the site's language; never a grade or score on the
 * page; Free never searches ("not on this plan"); a failed search says so; a path may have no search planned, with the
 * planner's reason; dig suggestions per path (contradicting, undocumented, needs more web, helps the main question for or
 * against); one reserve, kept while an investigation is open; "blocked until {reset}" when a closing found no credits
 * left; a dig's share of today as a percentage (Q14).
 *
 * Plan 2026-10-30-dig-model-revision.md, task W2-7: the new dig model's shapes (a path's rewrites by digs, the verdict on
 * the person's point of view, "paths changed since the answer was written", a dig's own answer with its level 1-10) and the
 * money rule's words (a new question's share of today, new starts waiting for the reset, the usage read's borrow notices,
 * a run's month pause) come from the contract too; the strip functions below hold them back from an older contract.
 */
import { z } from "zod";
import { DigLinkModeSchema } from "../../packages/contract/src/account-memory.js";
import {
  AnswerDigSchema,
  AnswerPathRewritesSchema,
  AnswerWebSchema,
  AskParentSchema,
  cutQuoteAtWordEdge,
  DebateInvestigationSchema,
  DIG_SUGGESTION_KINDS,
  DigSharePercentSchema,
  DigSuggestionSchema,
  DigSuggestionSideSchema,
  MonthPauseSchema,
  RoomNewStartsSchema,
  RoomReserveSchema,
  RunContinuedSchema,
  RunContinueRefusedSchema,
  RunContinueRequestSchema,
  UsageBorrowsSchema,
  WEB_CONTRACT_LIMITS,
  WEB_READ_DEPTHS,
  WEB_RESEARCHED_STATES,
  WEB_SEARCH_STATUSES,
  WebOtherPageSchema,
  WebPathSchema,
  WebSourceSchema,
  type AskParent,
  type DebateInvestigation,
  type DigSuggestion,
  type WebOtherPage,
  type WebPath,
  type WebSource
} from "../../packages/contract/src/web.js";

export const READ_DEPTHS = WEB_READ_DEPTHS;
export { WEB_SEARCH_STATUSES };
export const SUGGESTION_KINDS = DIG_SUGGESTION_KINDS;
export const SUGGESTION_SIDES = DigSuggestionSideSchema.options;
export const RESEARCHED_STATES = WEB_RESEARCHED_STATES;

/** The quote people see: the contract's cut (at most 120 characters, at a word edge, with "…"). */
export function cutQuote(text: string, maxChars: number = WEB_CONTRACT_LIMITS.quoteMaxChars): string {
  return cutQuoteAtWordEdge(text, maxChars);
}

/** One checked extract under a point (the contract's WebSourceSchema). */
export const DraftSourceSchema = WebSourceSchema;
export type DraftSource = WebSource;

/**
 * The two web fields one point (an answer node) gains, both REQUIRED here so the seed always states them (optional on
 * the contract's node). The contract's AnswerSchema adds the rule that the flag needs the locator among the sources.
 */
export const DraftNodeWebSchema = z.object({
  sources: z.array(WebSourceSchema).max(WEB_CONTRACT_LIMITS.sourcesPerPointMax),
  /** Set by the server: the point is LOOKED_UP and its locator is one of its own sources' extract ids. */
  looked_up_checked: z.boolean()
}).strict();
export type DraftNodeWeb = z.infer<typeof DraftNodeWebSchema>;

/** A page found outside the path's top pages (the contract's WebOtherPageSchema). */
export const DraftOtherPageSchema = WebOtherPageSchema;
export type DraftOtherPage = WebOtherPage;

/** One dig suggestion on a path (the contract's DigSuggestionSchema). */
export const DraftDigSuggestionSchema = DigSuggestionSchema;
export type DraftDigSuggestion = DigSuggestion;

/** The web part of one path (the contract's WebPathSchema). */
export const DraftWebPathSchema = WebPathSchema;
export type DraftWebPath = WebPath;

/** `Answer.web` (the contract's AnswerWebSchema). */
export const DraftAnswerWebSchema = AnswerWebSchema;

/** `AskRequest.parent` (the contract's AskParentSchema). */
export const DraftAskParentSchema = AskParentSchema;
export type DraftAskParent = AskParent;

/** An investigation (the contract's DebateInvestigationSchema). */
export const DraftInvestigationSchema = DebateInvestigationSchema;
export type DraftInvestigation = DebateInvestigation;

/** W2-7: `Answer.path_rewrites`, `Answer.dig`, a run's `month_pause` and the usage read's `borrowed` (the contract's). */
export const DraftPathRewritesSchema = AnswerPathRewritesSchema;
export const DraftAnswerDigSchema = AnswerDigSchema;
export const DraftMonthPauseSchema = MonthPauseSchema;
export const DraftUsageBorrowsSchema = UsageBorrowsSchema;
/**
 * Owner's screen review, 3 Nov 2026 (journey-d2, journey-f16, wait-f7): when a question started, so the waiting card says
 * "Started 14:31" on every device and after a reload. DRAFT: the contract's RunProjection has no `started_at` yet (its
 * schema is strict), so the mock sends it only on the draft view, or once the contract's own schema accepts it. Absent
 * while the question waits to start.
 */
export const DraftRunStartedAtSchema = z.iso.datetime();
/**
 * Owner review 3 Nov 2026 (wait-f11, map-f30, wait-f18): a FAILED run's `quota_used` ("NONE": nothing was taken from the
 * person's quota for it; "SOME": some was). In the contract since V4 start step Task 57c (RunProjectionSchema.quota_used), so the
 * normal view sends it too; this draft schema stays for the draft view's own check (apps/ui/lib/v4/failedRun.ts reads the field).
 */
export const DraftRunQuotaUsedSchema = z.enum(["NONE", "SOME"]);
export type DraftRunQuotaUsed = z.infer<typeof DraftRunQuotaUsedSchema>;
/** W2-7: Continue on a month-paused debate (no route in the contract yet; the mock serves POST /v1/runs/{id}/continue). */
export const DraftRunContinueRequestSchema = RunContinueRequestSchema;
export const DraftRunContinuedSchema = RunContinuedSchema;
export const DraftRunContinueRefusedSchema = RunContinueRefusedSchema;

/**
 * The room read's web part, with the contract's words (RoomReserveSchema, DigSharePercentSchema) and its rule (BLOCKED
 * names a full person window and its reset); the rest of the room read is the contract's AskRoomResponseSchema.
 */
const PERSON_SCOPES = new Set(["PERSON_DAY", "PERSON_WEEK", "PERSON_MONTH"]);
/**
 * The owner's screen review (3 Nov 2026: read-f19, public-f14, map-f33, map-f9): the person window a share is measured
 * against, the one that will actually stop this person ("of this month" on Free, "of this week" when the week binds).
 */
export const DraftShareScopeSchema = z.enum(["PERSON_DAY", "PERSON_WEEK", "PERSON_MONTH"]);
/** map-f9: what this question (the debate with its digs) has used of that window, for "This question: 11% of today". */
export const DraftQuestionShareSchema = z.object({ scope: DraftShareScopeSchema, percent: z.number().int().min(0).max(110) }).strict();
export const DraftRoomPartSchema = z.looseObject({
  room: z.enum(["FITS", "CLOSE", "FULL", "ALREADY_WAITING"]),
  scope: z.string().nullable(),
  reserve: RoomReserveSchema.optional(),
  dig_share_percent: DigSharePercentSchema.optional(),
  // W2-7 (money rule): a new question's share of today, and new starts waiting for the reset.
  start_share_percent: DigSharePercentSchema.optional(),
  new_starts: RoomNewStartsSchema.optional(),
  // Owner's screen review (3 Nov): the window the share above is of (DraftShareScopeSchema).
  share_scope: DraftShareScopeSchema.optional()
}).superRefine((room, context) => {
  if (room.reserve === "BLOCKED" && (room.room !== "FULL" || !PERSON_SCOPES.has(room.scope ?? ""))) {
    context.addIssue({ code: "custom", message: "BLOCKED names a full person window and its reset" });
  }
  if (room.new_starts !== undefined && (room.room !== "FULL" || !PERSON_SCOPES.has(room.scope ?? ""))) {
    context.addIssue({ code: "custom", message: "new starts wait only for the reset of a full person window" });
  }
  if (room.start_share_percent !== undefined && room.dig_share_percent !== undefined) {
    context.addIssue({ code: "custom", message: "a room read estimates a new question or a dig, not both" });
  }
  if (room.share_scope !== undefined && room.start_share_percent === undefined && room.dig_share_percent === undefined) {
    context.addIssue({ code: "custom", message: "share_scope names the window of a share the read carries" });
  }
});

/**
 * The room query's dig part as the query string carries it (strings), with the contract's rules (AskRoomQuerySchema):
 * a read for a dig names its parent, its mode and how many picks it combines; the mode and the picks only beside a parent.
 */
export const DraftRoomQueryPartSchema = z.object({
  dig_parent: z.uuid().optional(),
  dig_public_ref: z.uuid().optional(),
  dig_public_under: z.uuid().optional(),
  dig_mode: DigLinkModeSchema.optional(),
  dig_picks: z.string().regex(/^[0-9]{1,2}$/u).optional()
}).strict().superRefine((query, context) => {
  if (query.dig_parent !== undefined && query.dig_public_ref !== undefined) {
    context.addIssue({ code: "custom", message: "a dig names its own debate or a public page, never both" });
  }
  if (query.dig_parent === undefined && query.dig_public_ref === undefined && (query.dig_mode !== undefined || query.dig_picks !== undefined)) {
    context.addIssue({ code: "custom", message: "dig_mode and dig_picks go only beside dig_parent or dig_public_ref" });
  }
  if (query.dig_public_under !== undefined && query.dig_public_ref === undefined) {
    context.addIssue({ code: "custom", message: "dig_public_under goes only beside dig_public_ref" });
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Holding the draft fields back (today's contract does not know them yet)
// ---------------------------------------------------------------------------------------------------------------

type Json = Record<string, unknown>;

export function stripNode<T extends Json>(node: T): T {
  const { sources: _sources, looked_up_checked: _checked, ...rest } = node;
  return rest as T;
}

export function stripAnswer<T extends Json>(answer: T): T {
  // dig-f1 (V4 screen review, 3 Nov 2026): the first debate's main answer (decision 3 of 31 Oct) is held back too.
  const { web: _web, path_rewrites: _rewrites, dig: _dig, main_answer: _main, ...rest } = answer;
  const nodes = Array.isArray(rest.nodes) ? (rest.nodes as Json[]).map(stripNode) : rest.nodes;
  return { ...rest, nodes } as unknown as T;
}

/**
 * Without `reserve` and `dig_share_percent` (W1-6) and `start_share_percent` and `new_starts` (W2-7), a BLOCKED or
 * "new starts wait" room is today's FULL (a question waits for that reset).
 */
export function stripRoom<T extends Json>(room: T): T {
  // The share per path count goes with the dig's own share (the contract allows it only beside it).
  const { reserve: _reserve, dig_share_percent: _share, dig_share_by_paths: _byPaths, start_share_percent: _start, new_starts: _starts, share_scope: _scope,
    ...rest } = room;
  return rest as unknown as T;
}

/**
 * W2-7: without its month pause, a paused debate reads as today's RUNNING; the draft start time (journey-d2) goes too; without
 * `quota_used`, a failed run says nothing of the quota; without `question_share` (map-f9), the map shows no "This question". V4 start step,
 * Task 57g: without `continuable` (Task 57e's `reusable`), a failed run offers no "Continue where it stopped". Task 57m: without
 * `keeps_failing`, a failed run reads as one that cannot continue, as before.
 */
export function stripRun<T extends Json>(run: T): T {
  const { month_pause: _pause, started_at: _started, quota_used: _quota, question_share: _share, continuable: _continuable,
    keeps_failing: _keepsFailing, ...rest } = run;
  return rest as unknown as T;
}

/** W2-7: without its borrow notices, the usage read is today's (the day may still read above 100%). */
export function stripUsage<T extends Json>(usage: T): T {
  const { borrowed: _borrowed, ...rest } = usage;
  return rest as unknown as T;
}

/**
 * The owner's screen review (3 Nov 2026, "Your maps", ask-d5 B / map-f34): what the ask page's shelf reads from a row of
 * GET /v1/answers once the server says it (the API and the contract do not yet): when an open run started (`started_at`),
 * its map's four-shade bar (`map_bar`), whether the map changed since the person last opened it (`changed_since_visit`)
 * and the debate it was dug from (`dug_from`, null for a first question). The contract's rows are strict, so these are
 * held back from the website until the contract names them; /__mock/draft/v1/answers shows them.
 */
const SHELF_ROW_KEYS = ["started_at", "map_bar", "changed_since_visit", "dug_from"] as const;
export const DraftShelfRowPartSchema = z.object({
  started_at: z.iso.datetime().optional(),
  map_bar: z.object({
    sure: z.number().int().nonnegative(), sure_for_case: z.number().int().nonnegative(),
    still_argued: z.number().int().nonnegative(), didnt_hold: z.number().int().nonnegative()
  }).strict().optional(),
  changed_since_visit: z.boolean().optional(),
  dug_from: z.uuid().nullable().optional()
});

/**
 * The owner's screen review (3 Nov 2026, report-d1 A): before "Write it", the strip on the map says roughly what share of
 * today's quota writing the report uses ("Your report uses about 5% of today."), the way a dig's share comes from the room
 * read. The investigation read (GET /v1/runs/{id}/investigation) carries it as `report_share_percent` while a report can
 * be asked for on a paid plan (never on Free: its report comes from the small reserve). The contract's read is strict and
 * does not name it yet, so the website never receives it (the strip leaves the line out); the mock shows it at
 * /__mock/draft/v1/runs/<id>/investigation?shape=reports.
 */
export const REPORT_SHARE_KEY = "report_share_percent" as const;
export const DraftReportSharePartSchema = z.object({ report_share_percent: DigSharePercentSchema.min(5).optional() }).strict();

/** The report share's draft part of an investigation read, for checking against DraftReportSharePartSchema. */
export function reportShareProblems(reports: Json): string[] {
  const part = REPORT_SHARE_KEY in reports ? { [REPORT_SHARE_KEY]: reports[REPORT_SHARE_KEY] } : {};
  const result = DraftReportSharePartSchema.safeParse(part);
  return result.success ? [] : [JSON.stringify(result.error.issues)];
}

/** Without the report's share, an investigation read is today's. */
export function stripReportShare<T extends Json>(reports: T): T {
  const { [REPORT_SHARE_KEY]: _share, ...rest } = reports;
  return rest as unknown as T;
}

/** The shelf's draft parts of an answer list (each row's), for checking against DraftShelfRowPartSchema. */
export function answerIndexDraftProblems(index: Json): string[] {
  const rows = [...((index.items as Json[] | undefined) ?? []), ...((index.open_runs as Json[] | undefined) ?? [])];
  return rows.flatMap((row) => {
    const part = Object.fromEntries(SHELF_ROW_KEYS.filter((key) => key in row).map((key) => [key, row[key]]));
    const result = DraftShelfRowPartSchema.safeParse(part);
    return result.success ? [] : [`${String(row.run_ref)}: ${JSON.stringify(result.error.issues)}`];
  });
}

/** Without the shelf's parts, an answer list is today's. */
export function stripAnswerIndex<T extends Json>(index: T): T {
  const strip = (row: Json): Json => Object.fromEntries(Object.entries(row).filter(([key]) => !(SHELF_ROW_KEYS as readonly string[]).includes(key)));
  return {
    ...index,
    items: ((index.items as Json[] | undefined) ?? []).map(strip),
    open_runs: ((index.open_runs as Json[] | undefined) ?? []).map(strip)
  } as unknown as T;
}

/** A room query split into today's query and its draft dig part. */
export function splitRoomQuery(query: Readonly<Record<string, string>>): { query: Record<string, string>; dig: Record<string, string> } {
  const today: Record<string, string> = {};
  const dig: Record<string, string> = {};
  for (const [key, value] of Object.entries(query)) (key.startsWith("dig_") ? dig : today)[key] = value;
  return { query: today, dig };
}

/** An ask body split into today's ask and its draft parent (absent on a new question). */
export function splitAsk(body: unknown): { ask: unknown; parent: unknown } {
  if (body === null || typeof body !== "object" || Array.isArray(body) || !("parent" in body)) return { ask: body, parent: undefined };
  const { parent, ...ask } = body as Json;
  return { ask, parent };
}

/** The draft parts of an answer, for checking against the schemas above, plus W1-6's answer-level rule. */
export function answerDraftProblems(answer: Json): string[] {
  const problems: string[] = [];
  const web = DraftAnswerWebSchema.safeParse(answer.web);
  if (!web.success) problems.push(`web: ${JSON.stringify(web.error.issues)}`);
  // W2-7: the rewrites and a dig's own part are optional; when there, they pass the contract's schemas.
  if (answer.path_rewrites !== undefined) {
    const rewrites = DraftPathRewritesSchema.safeParse(answer.path_rewrites);
    if (!rewrites.success) problems.push(`path_rewrites: ${JSON.stringify(rewrites.error.issues)}`);
  }
  if (answer.dig !== undefined) {
    const dig = DraftAnswerDigSchema.safeParse(answer.dig);
    if (!dig.success) problems.push(`dig: ${JSON.stringify(dig.error.issues)}`);
  }
  for (const node of answer.nodes as Json[]) {
    const result = DraftNodeWebSchema.safeParse({ sources: node.sources, looked_up_checked: node.looked_up_checked });
    if (!result.success) problems.push(`node ${String(node.node_id)}: ${JSON.stringify(result.error.issues)}`);
    // W1-6: the checked flag stands only on a looked-up point whose locator is one of its own sources.
    const sources = Array.isArray(node.sources) ? (node.sources as Json[]) : [];
    if (node.looked_up_checked === true && (node.way_of_knowing !== "LOOKED_UP" || !sources.some((source) => source.extract_id === node.locator))) {
      problems.push(`node ${String(node.node_id)}: looked_up_checked needs a looked-up point whose locator is one of its sources`);
    }
  }
  return problems;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Schema = { safeParse: (body: unknown) => { success: boolean } } | any;

/**
 * The body to send: the full one when the contract's own schema already accepts it (W1-6 merged), else the draft fields
 * held back.
 */
export function contractOrDraft<T>(schema: Schema, full: T, strip: (body: T) => T): { body: T; draft: boolean } {
  if (schema.safeParse(full).success) return { body: full, draft: true };
  return { body: strip(full), draft: false };
}
