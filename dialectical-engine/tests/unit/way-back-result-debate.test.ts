// tests/unit/way-back-result-debate.test.ts (final review C1, C-I1, B-I1).
// THE WAY BACK for the intent-first release: after its upload the owner must still be able to switch the site back to the release before
// (835a6d892), and that release then reads, strictly, what a result debate stored here. Its shapes are in
// tests/fixtures/way-back-835a6d892/strict-shapes.ts; the shapes they share with this code are pinned here to their digests at that
// release (computed there from its own contract), so a later change to one fails here. What this release stores for a result debate runs
// through them: the private report's content (the end game is kept beside it), what the owner's Answer and the run read take a path's
// answer so far from (0160's row, without what the path settles: tests/integration/path-results-repository.test.ts reads the row itself).
// Made-up data only.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AnswerLengthSchema, DIG_MODEL_LIMITS, DepthModeSchema, INVESTIGATION_REPORT_LIMITS, InvestigationReportAnswerSchema, InvestigationReportPathSchema,
  InvestigationReportSourceSchema, InvestigationReportStorySchema, PathIdSchema, PathOutcomeSchema, PathTextSchema, PointOfViewVerdictSchema,
  PurposeLinesSchema, ScrutinySchema, TrustWordSchema, type EndGame
} from "@debateai/contract";
import { PATH_RESULT_LIMITS, START_PATH_AUTHORS, START_PATHS_SOURCES, START_STEP_LIMITS } from "@debateai/kernel";
import { DEBATE_SHAPE_PLAN_KEYS } from "@debateai/register";
import { closeInvestigation } from "../../apps/runner/src/investigation-close.js";
import { closingOf, memoryReports, settingsOver, team } from "../support/investigation-close-world.js";
import { branchFixture, branchesFixture, outcomeFixture } from "../support/branchesFixture.js";
import * as wayBack from "../fixtures/way-back-835a6d892/strict-shapes.js";

/** A shape's structure, as zod describes it (as tests/unit/way-back-release-reads-public-copies.test.ts digests it). */
const structureOf = (schema: z.ZodType) => z.toJSONSchema(schema, { unrepresentable: "any", io: "input" });
const digestOf = (schema: z.ZodType): string => createHash("sha256").update(JSON.stringify(structureOf(schema))).digest("hex").slice(0, 16);
const valueDigestOf = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

/**
 * Each digest computed at fca75cd4f from its own contract source; the same at 18864f597 and at 835a6d892, whose files of these shapes are
 * the same.
 */
const SHARED_SHAPES = {
  InvestigationReportAnswerSchema: [InvestigationReportAnswerSchema, "97ead50dc2f6b23f"],
  InvestigationReportStorySchema: [InvestigationReportStorySchema, "590176a756242afc"],
  InvestigationReportSourceSchema: [InvestigationReportSourceSchema, "2964f88c1dadf97a"],
  PathTextSchema: [PathTextSchema, "12bbedeaab611342"],
  PointOfViewVerdictSchema: [PointOfViewVerdictSchema, "d5552f18e3d253df"],
  TrustWordSchema: [TrustWordSchema, "26b975d1ba98d0f0"],
  PathIdSchema: [PathIdSchema, "72b6790b7e8aaee9"],
  AnswerLengthSchema: [AnswerLengthSchema, "9ebf29cab395ce9e"],
  DepthModeSchema: [DepthModeSchema, "5509b29f653d80e2"],
  ScrutinySchema: [ScrutinySchema, "ef5bed3bce8f64ba"]
} as const satisfies Record<string, readonly [z.ZodType, string]>;

const END_GAME: EndGame = Object.freeze({ asked_for: "A recipe", title: "Two-day panettone", parts: [{ heading: "Ingredients", lines: [
  { text: "Flour: 500 g", state: "SETTLED", other: null, why: null, unargued_amount: false }] }], choices: [],
  reasons: { why_this_version: "It rises slowly.", stands_against: "", what_next: "Bake one." }, open: [], set_aside: [], checking_changed: null,
  builds_on: null, harm: false }) as EndGame;

describe(`the way back to ${wayBack.WAY_BACK_RELEASE}: the shapes it shares with this release are unchanged`, () => {
  it.each(Object.entries(SHARED_SHAPES))("%s", (_name, [schema, digest]) => {
    expect(digestOf(schema)).toBe(digest);
  });

  it("a report's path is no longer shared (a point may hold a grey mark here): the copy it is read by is that release's own", () => {
    expect(digestOf(wayBack.InvestigationReportPathSchema)).toBe("ecfe0e2543eb56a6");
  });

  // The copy cannot drift, so today's own shape is pinned too: any other new member of a report's path fails here, before that release
  // refuses a whole report over it.
  it("today's report path, without the one known new mark on a point, is still that release's", () => {
    const today = structureOf(InvestigationReportPathSchema) as unknown as { properties: { points: { items: { properties: Record<string, unknown> } } } };
    const point = today.properties.points.items.properties;
    expect(point.mark).toEqual({ type: "string", enum: ["SAME_COMPANY_AGREED"] });
    delete point.mark;
    expect(valueDigestOf(today)).toBe("ecfe0e2543eb56a6");
  });

  it("the limits and lists its shapes are built from are its own", () => {
    expect(valueDigestOf(DIG_MODEL_LIMITS)).toBe("5311a154e6801bd2");
    expect(valueDigestOf(INVESTIGATION_REPORT_LIMITS)).toBe("8c3bcffb052b5088");
    expect([PATH_RESULT_LIMITS.whatChangedMax, PATH_RESULT_LIMITS.restsOnMax, START_STEP_LIMITS.pathMembersMax]).toEqual([3, 120, 54]);
    expect(START_PATHS_SOURCES).toEqual(["MENU", "RUN_BUILT", "DIG_PICKS"]);
    expect(START_PATH_AUTHORS).toEqual(["AI_SUGGESTION", "AI_COMBINED", "PERSON_EDITED", "PERSON_OWN_VIEW"]);
    expect(DEBATE_SHAPE_PLAN_KEYS).toEqual(["free", "plus", "pro", "max", "premium"]);
  });
});

describe(`the way back to ${wayBack.WAY_BACK_RELEASE}: what a result debate stores`, () => {
  it("a private report told of the end game: its content is the release before's own, the end game kept beside it", async () => {
    const store = memoryReports();
    expect(await closeInvestigation(settingsOver({ store, vendors: team(), endGame: END_GAME }), closingOf())).toBe("RECORDED");
    const contents = [...store.contents.values()];
    expect(contents).toHaveLength(1);
    const read = wayBack.InvestigationReportContentSchema.safeParse(contents[0]);
    expect(read.success, JSON.stringify(read.error?.issues)).toBe(true);
    expect([...store.endGames.values()]).toEqual([END_GAME]);
  });

  it("the release before refuses a report content holding an end game: the reason it is kept beside it", () => {
    const content = { v: 1, answer: { segments: ["Bake it at 180 degrees."] }, story: null, sources: [], shortened: false };
    expect(wayBack.InvestigationReportContentSchema.safeParse(content).success).toBe(true);
    expect(wayBack.InvestigationReportContentSchema.safeParse({ ...content, end_game: END_GAME }).success).toBe(false);
  });

  // A grey mark comes only from a check by the writer's own company (0275), and no step of the runner asks for one yet: until one does, no
  // stored report holds a mark. The second half is the gap that opens the day one does.
  it("a report's points without a grey mark are the release before's; one that holds a mark is refused there", () => {
    const pathWith = (point: object) => ({ line: "Bake it slowly.", summary: null, fate: null, level: 0,
      points: [{ text: "A slow oven keeps it soft.", trust: null, side: "for", sources: [], ...point }] });
    const contentWith = (point: object) => ({ v: 1, answer: { segments: ["Bake it at 180 degrees."] }, story: null, sources: [], shortened: false,
      paths: [InvestigationReportPathSchema.parse(pathWith(point))] });
    expect(wayBack.InvestigationReportContentSchema.safeParse(contentWith({})).success).toBe(true);
    expect(wayBack.InvestigationReportContentSchema.safeParse(contentWith({ mark: "SAME_COMPANY_AGREED" })).success).toBe(false);
  });

  it("a path's answer so far without settled (what 0160 keeps) is the release before's; with settled it is refused, so settled is kept beside it", () => {
    const settled = outcomeFixture("READY", { settled: "Flour: 500 g" });
    const { settled: _kept, ...row } = settled;
    expect(PathOutcomeSchema.parse(row)).toEqual(row);
    expect(wayBack.PathOutcomeSchema.safeParse(row).success).toBe(true);
    expect(wayBack.PathOutcomeSchema.safeParse(settled).success).toBe(false);
    // The owner's Answer and the run read of the release before: branches over that row.
    const branches = branchesFixture([branchFixture(1, { outcome: row as never }), branchFixture(2)]);
    expect(wayBack.AnswerBranchesSchema.safeParse(branches).success).toBe(true);
    expect(wayBack.AnswerBranchesSchema.safeParse(branchesFixture([branchFixture(1, { outcome: settled })])).success).toBe(false);
  });
});

// Completion round, item 3: dev's four readers of a debate's purpose lines (apps/api/src/purpose-lines.ts readPurposeLinesOf, apps/runner/src/
// path-rewrite-sources.ts and investigation-close-sources.ts purposeLinesOf, packages/serve/src/index.ts's answer read) each safeParse and,
// refused, go on with none. Lines holding `result`, `brief` or `harm` are refused there whole (its schema is strict): dropped, never a fault.
describe(`the way back to ${wayBack.WAY_BACK_RELEASE}: a debate's purpose lines`, () => {
  it("lines without the new members are read as they are; with result, brief or harm, the release before refuses them whole", () => {
    const plain = { answers: [{ question: "What is it for?", answer: "A Sunday bake" }], matters: "Taste" };
    expect(wayBack.PurposeLinesSchema.safeParse(PurposeLinesSchema.parse(plain)).success).toBe(true);
    const thing = { answers: [{ question: "What do you want to get?", answer: "A recipe", result: true, brief: "A full panettone recipe" }] };
    expect(PurposeLinesSchema.safeParse(thing).success).toBe(true);
    expect(wayBack.PurposeLinesSchema.safeParse(thing).success).toBe(false);
    expect(wayBack.PurposeLinesSchema.safeParse({ ...plain, harm: true }).success).toBe(false);
    expect(PurposeLinesSchema.safeParse({ ...plain, harm: true }).success).toBe(true);
  });
});
