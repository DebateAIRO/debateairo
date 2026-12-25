import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AnswerFloorSchema, AnswerSchema, DebateMapViewSchema, EdgeSchema, PathIdSchema, PublicBranchesSchema, PublicDigSourceSchema, PublicNodeSchema,
  PublicStoryShortSchema, ReadingLevelSchema, StoryLanguageTagSchema, VerdictStateSchema, type Answer, type EndGame, type PublicDigSource
} from "@debateai/contract";
import type { RunTotalsRows } from "@debateai/serve";
import { pageCountsCopyOf, pageCountsIn, pageCountsOf } from "../../apps/api/src/public-page-counts.js";
import { mergedPublicDebate, pathCopyOf, publicAnswerCopyOf, publicReportCopyOf, storedPublicCopyOf } from "../../apps/api/src/public-tree.js";
import { buildPublicDebateBody } from "../../apps/api/src/publications.js";
import { fittedReportContent, type InvestigationReportContent } from "../../apps/runner/src/investigation-close.js";
import { branchFixture, branchesFixture, outcomeFixture } from "../support/branchesFixture.js";
import { PUBLIC_SETTLED, endGameAnswer, pageEndGame, publicEndGame } from "../support/public-end-game-fixture.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";

/*
 * THE WAY BACK. After an upload the owner must still be able to switch the site back to the release it ran before, and that release
 * then reads every copy the new one stored on a public page: the first snapshot, each contribution, each main-answer version and each
 * report. Where it parses a copy strictly, one member it does not know makes it skip the copy, silently: a report vanishes, a
 * contribution is gone. This file holds that release's strict shapes for those copies, copied from its contract, and runs what this
 * code stores through them the way that release's reader does (`mergedPublicDebate` and `publicDebateOfStoredCopy` there): spreading
 * the whole copy where it spreads it (a report, the snapshot), picking members where it picks them (a contribution, a main answer).
 * The shapes the release shares with this code unchanged are taken from the contract here, each pinned to its digest at that release,
 * so a later change to one of them fails here too. Made-up data only.
 *
 * Update this file, the shapes and the digests, when the release that must stay a way back changes.
 */

/** The release that must stay a way back: the shapes below are its own. */
const WAY_BACK_RELEASE = "208992f2a";

/* ---------------------------------------------------------------- the shapes the way-back release shares unchanged */

/** A shape's structure, as zod describes it: a digest that changes when the shape changes. */
const digestOf = (schema: z.ZodType): string =>
  createHash("sha256").update(JSON.stringify(z.toJSONSchema(schema, { unrepresentable: "any", io: "input" }))).digest("hex").slice(0, 16);

/**
 * The public paths as that release has them: today's without `settled`, what a path settled, which the page adds at each read (Task 13), and
 * `settled_items`, the same item by item (stage 2). The test of the first snapshot below looks for the `settled` lines alone in the stored
 * copy; that `publicBranchesOf` copies no items is held by tests/unit/end-game-contract.test.ts. Its digest is still that release's, so any
 * other change to the shape fails here.
 */
const { settled: _settled, settled_items: _settledItems, ...releasePathShape } = PublicBranchesSchema.shape.paths.element.shape;
const ReleaseBranchesSchema = PublicBranchesSchema.extend({ paths: z.array(z.object(releasePathShape).strict()).min(1).max(8) });

const SHARED = {
  PathIdSchema: [PathIdSchema, "72b6790b7e8aaee9"],
  PublicDigSourceSchema: [PublicDigSourceSchema, "52c18b1d498381e6"],
  VerdictStateSchema: [VerdictStateSchema, "19add34d5dbc8a29"],
  PublicNodeSchema: [PublicNodeSchema, "322dda16b5f09992"],
  EdgeSchema: [EdgeSchema, "a5443740952c98ff"],
  PublicStoryShortSchema: [PublicStoryShortSchema, "4be0f73f4f3e7b49"],
  StoryLanguageTagSchema: [StoryLanguageTagSchema, "e246aabd01fc69b7"],
  AnswerFloorSchema: [AnswerFloorSchema, "f425699eafa5bb8a"],
  DebateMapViewSchema: [DebateMapViewSchema, "d20ea5935abdbd85"],
  PublicBranchesSchema: [ReleaseBranchesSchema, "f230bcc3d21ff004"],
  ReadingLevelSchema: [ReadingLevelSchema, "cf2f62262cdebb86"]
} as const satisfies Record<string, readonly [z.ZodType, string]>;

/* ---------------------------------------------------------------- the way-back release's own shapes, as its contract has them */

const StoryFate = z.enum(["HELD_UP", "PARTLY_HELD", "FELL", "SET_ASIDE"]);
const TrustWord = z.enum(["SURE", "SURE_FOR_CASE", "STILL_ARGUED", "DIDNT_HOLD"]);
const CALL_KINDS = ["WEB", "ARGUING", "SCORING", "CHECKING", "SUMMING", "ANSWER", "STORY", "OTHER"] as const;
const callCount = z.number().int().min(0).max(100_000);
const CallCount = z.object({ kind: z.enum(CALL_KINDS), calls: callCount, retries: callCount }).strict()
  .refine((one) => one.calls + one.retries > 0, { message: "A kind with no calls is left out" });
const CallCounts = z.array(CallCount).max(CALL_KINDS.length).superRefine((counts, context) => {
  const order = counts.map((one) => CALL_KINDS.indexOf(one.kind));
  if (order.some((at, index) => index > 0 && at <= order[index - 1]!)) context.addIssue({ code: "custom", message: "Kinds are listed once each, in their order" });
});
const PublicDigCalls = z.object({ total: z.number().int().min(0).max(100_000 * 2 * CALL_KINDS.length), counts: CallCounts.optional() }).strict();
const RunTotals = z.object({
  ais: z.number().int().min(0).max(100), calls: z.number().int().min(0).max(10_000_000), searches: z.number().int().min(0).max(10_000_000),
  pages: z.number().int().min(0).max(10_000_000), digs: z.number().int().min(0).max(10_000)
}).strict();
const PublicRunCalls = z.object({
  paths: z.array(z.object({ path_id: SHARED.PathIdSchema[0], counts: CallCounts }).strict()).max(8).superRefine((paths, context) => {
    const numbers = paths.map((one) => Number(one.path_id.slice(1)));
    if (numbers.some((at, index) => index > 0 && at <= numbers[index - 1]!)) context.addIssue({ code: "custom", message: "Paths are listed once each, in their order" });
  }),
  totals: RunTotals.optional()
}).strict();
/** A copy's `counts_ref` (apps/api public-page-counts.ts), read with `pageCountsIn`: a copy whose counts do not parse costs the page its totals line. */
const digest = z.string().regex(/^[0-9a-f]{32}$/u);
const pageCount = z.number().int().min(0).max(10_000_000);
const makerRefs = z.array(digest).max(100);
const PageCounts = z.object({
  dig_ref: digest, calls: pageCount, searches: pageCount, pages: pageCount, maker_refs: makerRefs,
  base: z.object({ calls: pageCount, searches: pageCount, pages: pageCount, digs: z.number().int().min(0).max(10_000), maker_refs: makerRefs }).strict(),
  kinds: CallCounts.optional()
}).strict();

const Part = z.string().trim().min(1).max(8_000);
const ReportAnswer = z.object({ segments: z.array(z.string().trim().min(1).max(12_000)).min(1).max(2) }).strict();
const ReportStory = z.object({
  short_answer: Part,
  what_would_change: Part,
  how_it_went: z.array(z.object({ dig_run_id: z.uuid(), paragraph: Part }).strict()).max(200),
  still_open: z.array(Part).max(12)
}).strict().superRefine((story, context) => {
  if (new Set(story.how_it_went.map((entry) => entry.dig_run_id.toLowerCase())).size !== story.how_it_went.length) {
    context.addIssue({ code: "custom", message: "each dig has at most one paragraph" });
  }
});
const ReportSource = z.object({
  site: z.string().trim().min(1).max(253),
  title: z.string().trim().min(1).max(500).nullable(),
  quote: z.string().trim().min(1).max(120),
  line: z.string().trim().min(1).max(2_500).nullable(),
  link: z.url({ protocol: /^https?$/u }).max(2_048).nullable().optional()
}).strict();
const View = z.object({ outcome: z.enum(["HELPED", "DID_NOT_HELP", "NOT_SETTLED"]), reason: Part }).strict();
const ReportPath = z.object({
  line: Part,
  summary: Part.nullable(),
  fate: StoryFate.nullable(),
  level: z.number().int().min(0).max(10),
  points: z.array(z.object({
    text: Part, trust: TrustWord.nullable(), side: z.enum(["for", "against"]).nullable(), sources: z.array(z.number().int().min(0).max(1_000)).max(40)
  }).strict()).max(200).optional(),
  dig: z.object({ picks: z.array(Part).max(40), own_words: z.array(Part).max(40), view: View.nullable(), changed: z.array(Part).max(40) }).strict().optional(),
  path_id: SHARED.PathIdSchema[0].optional(),
  trust: TrustWord.nullable().optional(),
  own: z.object({
    own_words: z.array(Part).min(1).max(4),
    view: z.object({ outcome: z.enum(["HELPED", "DID_NOT_HELP", "NOT_SETTLED"]), scope: z.enum(["PATH", "MAIN_QUESTION"]), reason: Part }).strict().nullable()
  }).strict().optional(),
  under: z.literal("QUESTION").optional()
}).strict().superRefine((path, context) => {
  if (path.level !== 0 && (path.path_id !== undefined || path.trust !== undefined || path.own !== undefined)) {
    context.addIssue({ code: "custom", message: "a path's id, trust word and own words are kept on a first-level path only" });
  }
  if (path.level === 0 && path.under !== undefined) context.addIssue({ code: "custom", message: "a first-level path is the first debate's own, never dug from the question" });
});
/** A report as the page shows it (contract investigation-report.ts PublicReportVersionSchema there). */
const PublicReportVersion = z.object({
  report_version: z.number().int().min(1),
  written_at: z.iso.datetime(),
  writer: z.string().trim().min(1).nullable(),
  answer: ReportAnswer,
  story: ReportStory.nullable(),
  sources: z.array(ReportSource).max(1_000),
  paths: z.array(ReportPath).max(1_608).optional(),
  shortened: z.boolean()
}).strict();

const PositionRef = z.string().trim().min(1).max(160);
const PositionLine = z.string().trim().min(1).max(2_000);
/** A contribution as the page shows it (contract web.ts PublicContributionSchema there). */
const PublicContribution = z.object({
  position_ref: PositionRef,
  contributor: z.string().trim().min(1).nullable(),
  contributed_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  line: PositionLine,
  summary: z.string().trim().min(1).max(4_000),
  fate: StoryFate,
  what_changed: z.array(z.string().trim().min(1).max(1_000)).max(3),
  update_ref: z.uuid().optional(),
  own_rewrite: z.boolean().optional(),
  on_ref: z.uuid().nullable().optional(),
  dig_paths: z.array(z.object({
    position_ref: PositionRef,
    line: PositionLine,
    fate: StoryFate,
    points: z.array(z.string().trim().min(1).max(4_000)).max(60),
    sources: z.array(SHARED.PublicDigSourceSchema[0]).max(64).optional()
  }).strict()).max(8).optional(),
  added_path: z.literal(true).optional(),
  calls: PublicDigCalls.optional()
}).strict();
/** The page's main answer once a contribution changed it (contract web.ts PublicMainAnswerSchema there). */
const PublicMainAnswer = z.object({
  updated_at: z.iso.datetime(),
  segments: z.array(z.object({ text: z.string().trim().min(1).max(12_000) }).strict()).min(1).max(2)
}).strict();
/** The page (contract index.ts PublicDebateSchema there): what a stored snapshot is parsed with, whole. */
const PublicDebate = z.object({
  public_ref: z.uuid(),
  author_pseudonym: z.string().trim().min(1),
  question: z.string().trim().min(1),
  published_at: z.iso.datetime(),
  answer: z.object({
    terminal: z.enum(["SERVED", "DOWNGRADED", "COMPONENTS_ONLY"]),
    verdict: SHARED.VerdictStateSchema[0].nullable(),
    verdict_available: z.boolean(),
    confidence_band: z.string().trim().min(1).nullable(),
    summary_segments: z.array(z.object({ text: z.string().min(1) }).strict()),
    badges: z.array(z.string()),
    residual_objections: z.array(z.string()),
    reversal_point: z.string().min(1),
    as_of: z.iso.datetime(),
    nodes: z.array(SHARED.PublicNodeSchema[0]).optional(),
    edges: z.array(SHARED.EdgeSchema[0]).optional(),
    tree_included: z.boolean().optional()
  }).strict(),
  story_short: SHARED.PublicStoryShortSchema[0].optional(),
  language: SHARED.StoryLanguageTagSchema[0].optional(),
  floor: SHARED.AnswerFloorSchema[0].optional(),
  map_view: SHARED.DebateMapViewSchema[0].optional(),
  contributions: z.array(PublicContribution).max(500).optional(),
  main_answer_update: PublicMainAnswer.optional(),
  author_name_gone: z.literal(true).optional(),
  changed_after_review: z.literal(true).optional(),
  reports: z.array(PublicReportVersion).max(200).optional(),
  branches: SHARED.PublicBranchesSchema[0].optional(),
  reading_level: SHARED.ReadingLevelSchema[0].optional(),
  calls: PublicRunCalls.optional(),
  report_older: z.literal(true).optional(),
  vote_count: z.number().int().nonnegative().optional()
}).strict();

/* ---------------------------------------------------------------- the way-back release's reader, for each kind of copy */

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
const reportCopyRow = Object.freeze({ report_version: 3, recorded_at: "2026-12-03T09:00:00.000Z", writer: "Quiet Heron" });
const updateRow = Object.freeze({ position_ref: "added:w", contributor: "Quiet Heron", contributed_at: "2026-12-02T18:30:00.000Z",
  update_id: "c1000000-0000-4000-8000-000000000001", recorded_at: "2026-12-02T19:00:00.000Z" });

/** A report copy: spread whole, with the row's own members. */
const wayBackReport = (opened: unknown) => PublicReportVersion.safeParse({ ...(isRecord(opened) ? opened : {}), report_version: reportCopyRow.report_version,
  written_at: new Date(reportCopyRow.recorded_at).toISOString(), writer: reportCopyRow.writer });
/** A contribution copy: its members picked one by one, its dig paths taken whole. */
const wayBackContribution = (opened: Readonly<Record<string, unknown>>, adds: boolean) => PublicContribution.safeParse({
  position_ref: updateRow.position_ref, contributor: updateRow.contributor, contributed_on: updateRow.contributed_at.slice(0, 10), line: opened.line, summary: opened.summary,
  fate: opened.fate, what_changed: opened.what_changed, update_ref: updateRow.update_id, own_rewrite: opened.own_rewrite === true, on_ref: opened.on_ref ?? null,
  dig_paths: opened.dig_paths ?? [], ...(adds ? { added_path: true } : {}) });
/** A main-answer copy: its segments alone. */
const wayBackMainAnswer = (opened: Readonly<Record<string, unknown>>) => PublicMainAnswer.safeParse({ updated_at: new Date(updateRow.recorded_at).toISOString(),
  segments: Array.isArray(opened.segments) ? opened.segments.map((text) => ({ text })) : [] });
/** A copy's counts, as that release's `pageCountsIn` reads them. */
const wayBackCounts = (opened: Readonly<Record<string, unknown>>) => PageCounts.safeParse(opened.counts_ref);
/** The stored snapshot: spread whole, with the author's name as the account holds it. */
const wayBackSnapshot = (stored: unknown) => {
  const { author_name_gone: _gone, ...copy } = isRecord(stored) ? stored : {};
  return PublicDebate.safeParse({ ...copy, author_pseudonym: "Quiet Heron" });
};
const issuesOf = (result: { success: boolean; error?: z.ZodError }): unknown => result.success ? [] : result.error!.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));

/* ---------------------------------------------------------------- what this code stores */

const PUBLICATION = "f5000000-0000-4000-8000-0000000000a1";
const DIG = "d5000000-0000-4000-8000-000000000001";
const SOURCE: PublicDigSource = { extract_id: "S1-1", quote: "Ridership halves from November.", title: "Winter ridership", site: "port.example.org",
  link: "https://port.example.org/winter", read_depth: "WHOLE", explanation: { text: "The port counts every boat.", language: "en" }, published_on: "2026-09-30", cited_by: [1] };

/** A public report as the runner seals it: with a reservation, written over a debate that rests on pages looked up on the web. */
const sealedReport: InvestigationReportContent = fittedReportContent({
  v: 1,
  answer: { segments: ["The ferry should keep running in winter, with fewer boats.", "Ridership counts for this winter would settle it."] },
  story: { short_answer: "Keep it, with fewer boats.", what_would_change: "A winter with full boats.",
    how_it_went: [{ dig_run_id: DIG, paragraph: "A dig looked at winter ridership." }], still_open: ["Whether the pier can close for two months."] },
  sources: [{ site: "port.example.org", title: "Winter ridership", quote: "Ridership halves from November.", line: "The port counts every boat.", link: "https://port.example.org/winter" }],
  paths: [
    { line: "Winter ridership falls.", summary: "It falls by half.", fate: "PARTLY_HELD", level: 0, path_id: "b1", trust: "SURE_FOR_CASE",
      points: [{ text: "Boats leave half empty.", trust: "SURE", side: "for", sources: [0] }],
      own: { own_words: ["I take it every day."], view: { outcome: "HELPED", scope: "PATH", reason: "The counts agree with you." } } },
    { line: "A winter timetable.", summary: null, fate: "HELD_UP", level: 1, under: "QUESTION",
      dig: { picks: ["Would a winter timetable do?"], own_words: [], view: null, changed: ["Winter is covered now."] } }
  ],
  shortened: false,
  state: "READY_WITH_RESERVATION",
  web_checked: true
});

/** A dig's own rewrite as the runner seals it: its result, what it settled, what is still open, its paths with their pages and checked points. */
const sealedRewrite = {
  text: { line: "Winter ridership falls: partly held.", summary: "A dig looked at winter.", fate: "PARTLY_HELD" }, what_changed: ["Winter is covered now."], view_reason: null,
  dig_paths: [{ position_ref: "b1", line: "Boats leave half empty.", fate: "HELD_UP" }, { position_ref: "b2", line: "The pier is needed.", fate: "FELL" }], rests_on: [],
  public_points: [
    { position_ref: "b1", points: [{ id: "n-1", text: "Boats leave half empty (S1-1).", onId: null, side: "for", trust: null, disputed: false }],
      sources: [SOURCE], checked: [{ place: 1, extract_id: "S1-1" }] },
    { position_ref: "b2", points: [{ id: "n-2", text: "The pier stands idle.", onId: null, side: "against", trust: null, disputed: false }] }
  ],
  result: "NARROWED", basis: "SOURCES", settled: "Winter ridership halves.",
  still_open: { text: "Whether the pier can close for two months.", would_settle: "The harbour's own plan for the pier." }
};

const rows = (tries: readonly string[], searches: readonly string[]): RunTotalsRows => ({
  runIds: ["run-0"], tries: tries.map((actorRef) => ({ actorRef, maker: null })), searches: searches.map((outcome) => ({ outcome })),
  readings: [{ pageId: "p1", maker: "anthropic", outcome: "READ" }]
});
const COUNTS = pageCountsOf({ publicationRef: PUBLICATION, digRunId: DIG, base: rows(["preview:claude-haiku-5-5", "preview:qwen-3-8-flash"], ["FOUND"]),
  dig: rows(["preview:claude-haiku-5-5"], ["FOUND"]), kinds: [{ kind: "WEB", calls: 1, retries: 0 }, { kind: "ARGUING", calls: 2, retries: 1 }] });

/**
 * A path debate's first snapshot, as the publish step builds and stores it: its paths, language, level and calls with their totals; with
 * `game`, from a debate that asked for a thing, whose answer is that end game's two plain texts.
 */
async function storedSnapshot(game?: EndGame, had = true): Promise<unknown> {
  const branches = branchesFixture([
    branchFixture(1, { title: "Winter ridership", question: "Does winter ridership fall?", outcome: outcomeFixture("READY", { trust: "SURE_FOR_CASE" }) }),
    branchFixture(2, { title: "The pier", question: "Is the pier needed?", author: "PERSON_OWN_VIEW", viewpoints: [{ title: null, question: "Is the pier needed?", own: true }],
      outcome: outcomeFixture("READY", { trust: "STILL_ARGUED" }) })
  ], { source: "MENU", width: 3 });
  const answer: Answer = game === undefined ? AnswerSchema.parse({ ...buildFairShapedAnswer(), branches })
    : endGameAnswer({ runId: "e5000000-0000-4000-8000-000000000001", text: game, inForce: game });
  const body = await buildPublicDebateBody({
    runId: "e5000000-0000-4000-8000-000000000001", answer, owner: { userId: "user-1", ownerRef: "owner-1" },
    readers: {
      stories: { readStoryShort: async () => null },
      repository: {
        readArgumentLanguageTag: async () => "en", readAnswerFloor: async () => null, readRunReadingLevel: async () => "plain",
        readOwnRun: async () => ({ rows: { tries: ["JUDGE:root:0", "JUDGE:root:1", "JUDGE:root:1"].map((callSiteKey) => ({ callSiteKey })), rootPlaceOf: new Map() },
          totals: { ais: 3, calls: 41, searches: 6, pages: 9, digs: 1 } })
      } as never,
      mapViews: { readMapView: async () => null } as never,
      ...(game === undefined || !had ? {} : { endGames: { readEndGame: async () => game, runHasEndGame: async () => true } })
    },
    source: { requestId: "request-1" } as never
  });
  return storedPublicCopyOf({ ...body, public_ref: PUBLICATION, author_pseudonym: "Quiet Heron", published_at: "2026-12-01T10:00:00.000Z" });
}

/* ---------------------------------------------------------------- the checks */

describe(`the release that must stay a way back (${WAY_BACK_RELEASE}) reads every copy this code stores on a public page`, () => {
  it("the shapes it shares with this code are still the ones it had", () => {
    expect(Object.fromEntries(Object.entries(SHARED).map(([name, [schema]]) => [name, digestOf(schema)])))
      .toEqual(Object.fromEntries(Object.entries(SHARED).map(([name, [, pinned]]) => [name, pinned])));
  });

  it("a report's copy: spread whole into its strict report, it parses; a reservation and a web check in the sealed report change nothing", () => {
    expect(sealedReport).toMatchObject({ state: "READY_WITH_RESERVATION", web_checked: true });
    const copy = publicReportCopyOf(sealedReport);
    expect(copy).not.toBeNull();
    expect(issuesOf(wayBackReport(copy))).toEqual([]);
  });

  // Migration 0206: a report's reservation is read beside its copy (identity.read_public_debate_report_outcomes), never written into it, and the
  // way-back release reads the report rows (0150's identity.read_public_debate_reports) member by member, which 0206 does not change.
  it("a report's reservation is read beside its copy, never stored in it: the copy parses as before, and only this code's page read says it", async () => {
    const copy = publicReportCopyOf(sealedReport)!;
    expect(copy).not.toHaveProperty("state");
    expect(issuesOf(wayBackReport(copy))).toEqual([]);
    const snapshot = { ...(await storedSnapshot() as object), author_pseudonym: "Quiet Heron" } as never;
    const row = { ...reportCopyRow, requested_at: "2026-12-03T08:00:00.000Z", content: copy as never };
    const read = (reportOutcomes?: readonly Readonly<{ report_version: number; outcome: "READY" | "READY_WITH_RESERVATION" }>[]) =>
      mergedPublicDebate(snapshot, { updates: [], reports: [row], open: (content) => content, ...(reportOutcomes === undefined ? {} : { reportOutcomes }) }).reports?.[0];
    expect(read([{ report_version: 3, outcome: "READY_WITH_RESERVATION" }])).toMatchObject({ report_version: 3, state: "READY_WITH_RESERVATION" });
    expect(read([{ report_version: 3, outcome: "READY" }])).toMatchObject({ report_version: 3, state: "READY" });
    // No outcome row (an older API, or a read that failed): the report reads as its copy says, with no reservation line.
    expect(read()).not.toHaveProperty("state");
    expect(read([{ report_version: 4, outcome: "READY_WITH_RESERVATION" }])).not.toHaveProperty("state");
  });

  // Migrations 0259 and 0260: a report's story served not checked is read beside its copy (identity.read_public_debate_report_outcomes_v3), never written
  // into it, so the copy the way-back release parses is the same bytes as before.
  it("a report's story served not checked is read beside its copy, never stored in it: only this code's page read says it, and only with a story", async () => {
    const copy = publicReportCopyOf({ ...sealedReport, story_not_checked: true })!;
    expect(copy).not.toHaveProperty("story_not_checked");
    expect(copy).toEqual(publicReportCopyOf(sealedReport));
    expect(issuesOf(wayBackReport(copy))).toEqual([]);
    const snapshot = { ...(await storedSnapshot() as object), author_pseudonym: "Quiet Heron" } as never;
    const read = (content: unknown, reportOutcomes?: readonly Readonly<{ report_version: number; outcome: "READY" | "READY_WITH_RESERVATION"; story_not_checked?: boolean }>[]) =>
      mergedPublicDebate(snapshot, { updates: [], reports: [{ ...reportCopyRow, requested_at: "2026-12-03T08:00:00.000Z", content: content as never }],
        open: (opened) => opened, ...(reportOutcomes === undefined ? {} : { reportOutcomes }) }).reports?.[0];
    expect(read(copy, [{ report_version: 3, outcome: "READY_WITH_RESERVATION", story_not_checked: true }]))
      .toMatchObject({ report_version: 3, state: "READY_WITH_RESERVATION", story_not_checked: true });
    expect(read(copy, [{ report_version: 3, outcome: "READY_WITH_RESERVATION", story_not_checked: false }])).not.toHaveProperty("story_not_checked");
    // 0206's reader (an API before 0259) says nothing of it, nor does a read that failed.
    expect(read(copy, [{ report_version: 3, outcome: "READY_WITH_RESERVATION" }])).not.toHaveProperty("story_not_checked");
    expect(read(copy)).not.toHaveProperty("story_not_checked");
    // A report whose copy holds no story is never marked.
    expect(read({ ...copy, story: null }, [{ report_version: 3, outcome: "READY", story_not_checked: true }])).not.toHaveProperty("story_not_checked");
  });

  it("a dig's own rewrite's copy, with its result, basis, what it settled, what is still open and its checked points: every member it picks parses", () => {
    const copy = pathCopyOf(sealedRewrite, { ownRewrite: true, writtenAt: "2026-12-02T19:00:00.000Z", onRef: null, positionRef: "added:w" });
    expect(copy).toMatchObject({ result: "NARROWED", basis: "SOURCES", settled: "Winter ridership halves.", added_path: true,
      dig_checked: [{ position_ref: "b1", points: [{ place: 1, extract_id: "S1-1" }] }] });
    // The sweep adds the dig's counts as it stores the copy: `counts_ref` in that release's shape, the first debate's own searches beside it.
    expect(COUNTS.base.first_searches).toBe(1);
    const stored = { ...copy!, ...pageCountsCopyOf(COUNTS) };
    expect(stored.first_searches).toBe(1);
    expect(issuesOf(wayBackContribution(stored, true))).toEqual([]);
    expect(wayBackContribution(stored, true).data?.dig_paths?.[0]?.sources).toEqual([SOURCE]);
    expect(issuesOf(wayBackCounts(stored))).toEqual([]);
    expect(pageCountsIn(stored)).toEqual(COUNTS);
    // A climb's copy on a path above the dig.
    const climb = pathCopyOf(sealedRewrite, { ownRewrite: false, writtenAt: "2026-12-02T19:05:00.000Z", onRef: "c1000000-0000-4000-8000-000000000002", positionRef: "b1" })!;
    expect(issuesOf(wayBackContribution({ ...climb, ...pageCountsCopyOf(COUNTS) }, false))).toEqual([]);
  });

  it("a dig's own rewrite whose path was settled item by item (stage 2, Task 31b): the items stand beside the members that release picks, and each of those parses", () => {
    const settles = { items: [{ item: "Butter: 180 g", rests_on: ["n1"], disputed: true, other: "200 g" }], not_taken: [], nothing_settled: null };
    const copy = pathCopyOf({ ...(sealedRewrite as Record<string, unknown>), settles }, { ownRewrite: true, writtenAt: "2026-12-02T19:00:00.000Z", onRef: null, positionRef: "added:w" })!;
    expect(copy.settled_items).toEqual([{ text: "Butter: 180 g", open: true, other: "200 g" }]);
    expect(issuesOf(wayBackContribution({ ...copy, ...pageCountsCopyOf(COUNTS) }, true))).toEqual([]);
  });

  it("a main-answer version's copy, with what moved: its segments parse", () => {
    const sealed = { v: 1, segments: ["Keep the ferry in winter, with fewer boats.", "This winter's counts would settle it."], position_ref: "added:w", trigger: "PATH_ADDED",
      moved: "Fewer boats in winter, not none.", dig_result: { place: "w", result: "NARROWED", basis: "SOURCES", settled: "Winter ridership halves." } };
    const copy = publicAnswerCopyOf(sealed, "2026-12-02T19:10:00.000Z");
    expect(copy).toMatchObject({ moved: "Fewer boats in winter, not none." });
    const stored = { ...copy!, ...pageCountsCopyOf(COUNTS) };
    expect(issuesOf(wayBackMainAnswer(stored))).toEqual([]);
    expect(issuesOf(wayBackCounts(stored))).toEqual([]);
    expect(pageCountsIn(stored)).toEqual(COUNTS);
  });

  it("a path debate's first snapshot, with its paths, language, level and calls with their totals: spread whole, it parses", async () => {
    const stored = await storedSnapshot();
    expect(stored).toMatchObject({ language: "en", reading_level: "plain", calls: { totals: { calls: 41 } } });
    expect((stored as { branches?: { paths: unknown[] } }).branches?.paths).toHaveLength(2);
    expect(issuesOf(wayBackSnapshot(stored))).toEqual([]);
  });

  // Task 13 (migration 0281): the end game and the paths' settled lines are checked with the body but never stored in the first copy; they go
  // beside it, and that release reads the plain text it always read.
  it("the first snapshot of a debate whose answer is an end game: stored without it, the same bytes as without its structure, spread whole it parses", async () => {
    const game = publicEndGame({ harm: true });
    const stored = await storedSnapshot(game);
    for (const key of ["end_game", "advice_line", "result"]) expect(stored).not.toHaveProperty(key);
    for (const settled of Object.values(PUBLIC_SETTLED)) expect(JSON.stringify(stored)).not.toContain(JSON.stringify(settled));
    expect(JSON.stringify(stored)).toBe(JSON.stringify(await storedSnapshot(game, false)));
    const read = wayBackSnapshot(stored);
    expect(issuesOf(read)).toEqual([]);
    expect(read.data!.answer.summary_segments[0]!.text).toContain("Butter: 180 g");
  });

  // Task 31f: where a reader's dig on an open point starts is said by the page's read alone. The answer a copy is made from has no member for it.
  it("a page's own places to dig its open points from are in no stored copy: an answer that says them is refused, so none can be made from it", async () => {
    const stored = await storedSnapshot(publicEndGame());
    const placed = pageEndGame({ open: publicEndGame().open.map((item, at) => ({ ...item, dig_place: `eg:first:${String(at)}`, dig_lands_on: "b1" as const })) });
    await expect(storedSnapshot(placed)).rejects.toThrow(/dig_place.*dig_lands_on/u);
    expect(JSON.stringify(stored)).not.toMatch(/dig_place|dig_lands_on/u);
  });

  it("a main-answer version's copy whose sealed text carries more than its words keeps the words alone, and the members it picks parse", () => {
    const sealed = { v: 1, segments: ["Keep the ferry in winter, with fewer boats."], position_ref: "added:w", trigger: "PATH_ADDED", end_game: publicEndGame() };
    const copy = publicAnswerCopyOf(sealed, "2026-12-02T19:10:00.000Z");
    expect(copy).not.toHaveProperty("end_game");
    const stored = { ...copy!, ...pageCountsCopyOf(COUNTS) };
    expect(issuesOf(wayBackMainAnswer(stored))).toEqual([]);
    expect(issuesOf(wayBackCounts(stored))).toEqual([]);
  });
});
