// tests/unit/way-back-end-game.test.ts (final review C1, C-I1, B-I1; the end game, stage 1).
// THE WAY BACK for the intent-first release: after its upload the owner must still be able to switch the site back to the release before
// (r49, 78fcd1745, the live one), and that release then reads, strictly, what this one stored. Its shapes are in
// tests/fixtures/way-back-78fcd1745/strict-shapes.ts; the shapes they share with this code are pinned here to their digests at that
// release (computed there from its own code), so a later change to one fails here. What this release stores for a result debate runs
// through them: the private report's content (the end game is kept beside it), what the owner's Answer and the run read take a path's
// answer so far from (0160's row, without what the path settles: tests/integration/path-results-repository.test.ts reads the row itself).
// Made-up data only.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AnswerLengthSchema, DIG_MODEL_LIMITS, DepthModeSchema, INVESTIGATION_REPORT_LIMITS, InvestigationReportAnswerSchema, InvestigationReportPathSchema,
  InvestigationReportSourceSchema, InvestigationReportStorySchema, PathIdSchema, PathOutcomeSchema, PathSettlesSchema, PathTextSchema, PointOfViewVerdictSchema,
  NotebookSchema, PublicDebateSchema, PublicEndGamePieceSchema, PurposeLinesSchema, ScrutinySchema, StoryBodySchema, TrustWordSchema, EndGameSchema, endGamePlainTexts, publicNotebookOf, type AnswerStory, type EndGame, type Notebook
} from "@debateai/contract";
import { PATH_RESULT_LIMITS, START_PATH_AUTHORS, START_PATHS_SOURCES, START_STEP_LIMITS } from "@debateai/kernel";
import {
  DEBATE_SHAPE_PLAN_KEYS, FORMULAS_NEW_TO_THIS_RELEASE, computeStructuralCeilingBasis, debateShapePolicyRow, debateShapePolicyStartValues,
  debateShapeStartStepStartValues, endGamePolicyFor, isShapeReceiptV2, resolveDebateShapeV2
} from "@debateai/register";
import { endGameMembersOf } from "@debateai/serve";
import { mergedPublicPage, publicEndGameOf, publicMaterialOf, versionPieceFrom } from "../../apps/api/src/public-tree.js";
import { publishableCallsOf } from "../../apps/api/src/publications.js";
import { finishEndGame } from "../../apps/runner/src/end-game-checks.js";
import { closeInvestigation } from "../../apps/runner/src/investigation-close.js";
import { withChangedLines } from "../../apps/runner/src/end-game-changes.js";
import { notebookAfterDig, notebookWithPointClosed, notebookWithPublicDig, refsOfPoint } from "../../apps/runner/src/notebook.js";
import { settlesOfRewrite } from "../../apps/runner/src/path-rewrite-material.js";
import { closingOf, memoryReports, settingsOver, team } from "../support/investigation-close-world.js";
import { SETTLES_FIXTURE, branchFixture, branchesFixture, outcomeFixture, settlingOutcomeFixture } from "../support/branchesFixture.js";
import { heldRoundsAskContractMember } from "../../apps/api/src/start-paths-at-ask.js";
import { buildKeptShapePlan, shapePositionsFromPaths, type PathsRunPath } from "../../apps/runner/src/path-plan.js";
import { digEndGameOfAskContract, digOnPageOfAskContract, digRunOfAskContract, readsOwnExamplesOf, resultDebateOf } from "../../apps/runner/src/result-debate.js";
import { buildScrutinyLegs, buildShapePlan } from "../../apps/runner/src/shape-plan.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import * as savedQuestions from "../fixtures/way-back-835a6d892/saved-questions.js";
import * as wayBack from "../fixtures/way-back-78fcd1745/strict-shapes.js";

/** A shape's structure, as zod describes it (as tests/unit/way-back-release-reads-public-copies.test.ts digests it). */
const structureOf = (schema: z.ZodType) => z.toJSONSchema(schema, { unrepresentable: "any", io: "input" });
const digestOf = (schema: z.ZodType): string => createHash("sha256").update(JSON.stringify(structureOf(schema))).digest("hex").slice(0, 16);
const valueDigestOf = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

/** Each digest computed at 78fcd1745 from its own contract source. */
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

  // The copies too: each digest is the shape's own at that release, so a copy taken from another state of the code cannot stand in for it.
  it.each([
    ["a private report's content", wayBack.InvestigationReportContentSchema, "d0fa76c0df0217e4"],
    ["a path's answer so far", wayBack.PathOutcomeSchema, "5445dde4a87620da"], ["the owner's Answer branches", wayBack.AnswerBranchesSchema, "ac854b8f280a20b6"],
    ["a debate's purpose lines", wayBack.PurposeLinesSchema, "c4c3356d6b2e7394"], ["a path debate's receipt", wayBack.debateShapeReceiptV2Schema, "3b4860e9ad68e3ef"],
    ["a piece of the first answer", wayBack.ComposedSegmentSchema, "949b6cf2e272623d"], ["an answer written again", wayBack.MainAnswerSegmentsSchema, "a27cfb0578925159"],
    ["the story", StoryBodySchema, "bd4a6514876038ce"], ["a public page's totals", wayBack.RunTotalsSchema, "0d4280b82fa9b733"],
    // A kept question (way-back-saved-questions.test.ts runs what this release's page saves through these forms).
    ["a kept question", savedQuestions.SavedQuestionDocSchema, "69ac31b7904bfb9b"], ["its reading half", savedQuestions.SavedQuestionReadingSchema, "93f4a90807b5f9bd"],
    ["its page half", savedQuestions.SavedQuestionPageSchema, "c20351f61a502ebf"], ["its clarifying reply", savedQuestions.AskClarifyResponseSchema, "f54b74220ccfe924"]
  ])("the copy of %s is that release's own", (_name, schema, digest) => {
    expect(digestOf(schema)).toBe(digest);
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

  it("an answer no AI could check: the mark is only in what is kept beside it, so that release reads the report and the text as ever", async () => {
    const unchecked: EndGame = { ...END_GAME, unchecked: true };
    const store = memoryReports();
    expect(await closeInvestigation(settingsOver({ store, vendors: team(), endGame: unchecked }), closingOf())).toBe("RECORDED");
    const [content] = [...store.contents.values()];
    expect(wayBack.InvestigationReportContentSchema.safeParse(content).success).toBe(true);
    expect(JSON.stringify(content)).not.toContain("unchecked");
    expect([...store.endGames.values()]).toEqual([unchecked]);
    expect(whatThePreviousReleaseReads(unchecked)).toEqual(whatThePreviousReleaseReads(END_GAME));
    expect(previousStrictAnswer.safeParse(whatThePreviousReleaseReads(unchecked)).success).toBe(true);
  });

  it("the release before refuses a report content holding an end game: the reason it is kept beside it", () => {
    const content = { v: 1, answer: { segments: ["Bake it at 180 degrees."] }, story: null, sources: [], shortened: false };
    expect(wayBack.InvestigationReportContentSchema.safeParse(content).success).toBe(true);
    expect(wayBack.InvestigationReportContentSchema.safeParse({ ...content, end_game: END_GAME }).success).toBe(false);
  });

  // The gap the release guide names: a private report's PDF graphic is stored in its content, a member that release does not know, so it reads
  // the whole report as one it could not write, until this release serves again. With the end game on or off alike.
  it("a private report stored with a graphic for its PDF is refused there; the same report without one is read", async () => {
    const store = memoryReports();
    const graphic = () => JSON.stringify({ graphics: [{ kind: "fork", title: "It turns on the season", entries: [
      { name: "At rush hour", text: "Build the pier.", quote: "Build the pier for rush hour" },
      { name: "In winter", text: "Expect it half empty.", quote: "expect it half empty from November" }] }] });
    expect(await closeInvestigation(settingsOver({ store, vendors: team({ graphic }) }), closingOf())).toBe("RECORDED");
    const [content] = [...store.contents.values()] as Array<Record<string, unknown>>;
    expect(content!.graphics).toHaveLength(1);
    expect(wayBack.InvestigationReportContentSchema.safeParse(content).success).toBe(false);
    const { graphics: _graphics, ...rest } = content!;
    expect(wayBack.InvestigationReportContentSchema.safeParse(rest).success).toBe(true);
  });

  // The same gap on a public page, also named by the guide: the count of one company's AIs stands in the snapshot's totals, so that release
  // refuses the page of such a debate whole and leaves it out of its list.
  it("a public page's totals are read there; those of a debate one company's AIs argued are refused", () => {
    const paths = [{ path_id: "b1", counts: [{ kind: "ARGUING" as const, calls: 3, retries: 0 }] }];
    const totals = { ais: 1, calls: 3, searches: 0, pages: 0, digs: 0 };
    const storedOf = (counted: Parameters<typeof publishableCallsOf>[1]) => publishableCallsOf(paths, counted)!.totals;
    expect(wayBack.RunTotalsSchema.safeParse(storedOf(totals)).success).toBe(true);
    expect(storedOf({ ...totals, models: 2 })).toMatchObject({ models: 2 });
    expect(wayBack.RunTotalsSchema.safeParse(storedOf({ ...totals, models: 2 })).success).toBe(false);
  });

  // A grey mark comes only from a check by the writer's own company (0275), in a debate one company's AIs argued. The second half is the gap:
  // that release reads such a report as one it could not write, until this release serves again (the release guide says so).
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

  it("with the items a path settled beside its text, the same: without the two it is the release before's row, with either it is refused", () => {
    const settling = settlingOutcomeFixture();
    const { settled: _settled, settles: _settles, ...row } = settling;
    expect(wayBack.PathOutcomeSchema.safeParse(row).success).toBe(true);
    expect(wayBack.PathOutcomeSchema.safeParse(settling).success).toBe(false);
    expect(wayBack.PathOutcomeSchema.safeParse({ ...row, settles: settling.settles }).success).toBe(false);
  });
});

describe(`the way back to ${wayBack.WAY_BACK_RELEASE}: a path a dig rewrote in items`, () => {
  it("is read there as the same row without them: the page's text and the climb's", () => {
    const row = { text: { line: "Bake it slowly.", summary: "It holds its shape.", fate: "HELD_UP" }, what_changed: ["Less butter."], view_reason: null,
      dig_paths: [{ position_ref: "b1", line: "Less butter holds.", fate: "HELD_UP" }], rests_on: ["n1"], result: "NARROWED", basis: "REASONING", settled: "170 g is enough." };
    const inItems = JSON.parse(JSON.stringify({ ...row, settles: SETTLES_FIXTURE })) as unknown;
    expect(wayBack.storedText(row)).toMatchObject({ text: row.text, result: { result: "NARROWED", settled: "170 g is enough." } });
    expect(wayBack.storedText(inItems)).toEqual(wayBack.storedText(row));
    expect(wayBack.storedPathTextOf(inItems)).toEqual(row.text);
    expect(wayBack.storedPathTextOf(row)).toEqual(row.text);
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

/** A recipe as an end game: an open line with its other option, reasons, a choice, an open question and something set aside. */
const RECIPE: EndGame = EndGameSchema.parse({ ...END_GAME, title: "Butter cake", parts: [
  { heading: "Ingredients", lines: [{ text: "Butter: 180 g", state: "SETTLED", other: null, why: null, unargued_amount: false },
    { text: "Sugar: 150 g", state: "STILL_OPEN", other: "120 g", why: null, unargued_amount: false }] },
  { heading: null, lines: [{ text: "Bake for 40 minutes.", state: "SETTLED", other: null, why: null, unargued_amount: false }] }],
choices: [{ choice: "Butter, not oil", why: "It keeps the crumb short." }],
reasons: { why_this_version: "It stays soft for days.", stands_against: "It needs a long rest.", what_next: "Bake a half first." },
open: [{ text: "How long it keeps", mark: "STILL_OPEN", would_change: null }],
set_aside: [{ what: "A yeast dough", why: "It takes a day more.", reason: null }], checking_changed: "Less sugar." });

/** What this release stores of an end game where that release looks for an answer: its two plain texts, first answer and later version alike. */
const whatThePreviousReleaseReads = (endGame: EndGame) => {
  const texts = endGamePlainTexts(endGame);
  return { composed_text: texts.map((text, at) => ({ segment_id: `segment-${String(at + 1)}`, text, load_bearing: at === 0, served_number_refs: [] })),
    segments: texts.map((text) => ({ text })) };
};
/** A made-up story of that debate, by the shape both releases store and read (packages/contract/src/story.ts is the same file at both). */
const cited = (text: string) => ({ text, node_refs: [] });
const STORY_BODY = StoryBodySchema.parse({ shape_id: "made-up", short: { headline: "It is worth baking.", summary: "The AIs agree on a short bake.",
  confidence: "Fairly sure.", paths: [{ position_ref: "p1", fate: "HELD_UP", line: "Bake it with butter.", node_refs: [] }], change: cited("A dry crumb.") },
why: { reasons: [cited("Butter keeps it soft.")] },
long: { sections: ["One", "Two", "Three"].map((title) => ({ title, paragraphs: [cited(`${title}: what the AIs said.`)] })) }, reviewer_note: null });
/** Only a ready story has a body. */
const storyOf = (status: AnswerStory["status"]): AnswerStory => ({ status,
  story: status === "READY" || status === "READY_WITH_RESERVATION" ? STORY_BODY : null } as AnswerStory);
const previousStrictAnswer = z.object({ composed_text: z.array(wayBack.ComposedSegmentSchema), segments: wayBack.MainAnswerSegmentsSchema }).strict();

describe(`the way back to ${wayBack.WAY_BACK_RELEASE}: the answer of an end game, as text`, () => {
  it("that release's strict shapes take the stored text, of the first answer and of one written again after a dig", () => {
    const read = previousStrictAnswer.safeParse(whatThePreviousReleaseReads(RECIPE));
    expect(read.success, JSON.stringify(read.error?.issues)).toBe(true);
  });

  it("an answer written again after a dig: its card splits the text, each line a paragraph of its own, an open line with its other option", () => {
    const paragraphs = wayBack.pageParagraphs(whatThePreviousReleaseReads(RECIPE).segments.map((segment) => segment.text));
    expect(paragraphs).toEqual(["Butter cake", "Ingredients", "Butter: 180 g", "Sugar: 150 g (120 g)", "Bake for 40 minutes.",
      "It stays soft for days.", "It needs a long rest.", "Bake a half first.", "Butter, not oil — It keeps the crumb short.",
      "How long it keeps", "A yeast dough — It takes a day more.", "Less sugar."]);
  });

  it("the first answer: story first, so the private page shows the thing itself only when there is no story; the public page folds it below", () => {
    const { composed_text } = whatThePreviousReleaseReads(RECIPE);
    const ready = storyOf("READY");
    const shown = wayBack.privatePageWords({ composed_text }, ready);
    expect(shown).toMatchObject({ headline: "It is worth baking.", summary: "The AIs agree on a short bake.", paths: ["Bake it with butter."], fallbackText: null });
    expect(JSON.stringify(shown)).not.toContain("Butter: 180 g");
    expect(wayBack.privatePageWords({ composed_text }, storyOf("READY_WITH_RESERVATION")).fallbackText).toBeNull();
    // No story, one still being written, or one that failed: the text itself, whole.
    for (const story of [null, storyOf("WRITING"), storyOf("UNAVAILABLE")]) {
      const text = wayBack.privatePageWords({ composed_text }, story).fallbackText;
      expect(text).toBe(composed_text.map((segment) => segment.text).join("\n\n"));
      expect(text).toContain("Butter: 180 g");
    }
    const page = { answer: { summary_segments: composed_text } };
    expect(wayBack.publicPageWords(page, { summary: "The AIs agree on a short bake." }).sections[0]!.paragraphs).toContain("Butter: 180 g");
    expect(wayBack.publicPageWords(page, undefined).fallbackText).toContain("Butter: 180 g");
  });

  it("the advice line is no part of the text, so that release shows such an answer without it", () => {
    expect(endGamePlainTexts({ ...RECIPE, harm: true })).toEqual(endGamePlainTexts(RECIPE));
  });

  /** A path debate's own receipt, as this release writes one with the end game off. */
  const receiptOf = (oneCompany: boolean) => JSON.parse(JSON.stringify(computeStructuralCeilingBasis({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3,
    finalRetryAttempts: 1, maxRecompose: 1, maxCooldownHoldsPerRun: 2, branchingFactor: 2, compositionSegmentCap: 3, fixedOrgansPerComposition: 5,
    reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, panelSize: oneCompany ? 1 : 5, depth: 1, ...(oneCompany ? { oneCompany: true as const } : {}),
    shapeV2: resolveDebateShapeV2(debateShapePolicyStartValues(), "plus", { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard",
      paths: 5, pathsSource: "MENU" }, oneCompany ? 1 : 5, oneCompany) }))) as Record<string, unknown>;

  it("with the end game off, the receipt of a debate of one company's AIs is none there either: the reason WBCOUNT counts those too", () => {
    const basis = receiptOf(true);
    expect(basis).toMatchObject({ formula_version: wayBack.DEBATE_SHAPE_V2_FORMULA_VERSION, one_company: true, shape: { graders: 0 } });
    expect(wayBack.isShapeReceiptV2(basis)).toBe(false);
  });

  it("the receipt of a debate that writes one is no shape receipt there: no paths, no carrying on, and the reason WBCOUNT waits", () => {
    // A path debate's own receipt, as this release writes one without an end game: the same shape, read there, stops being one under a new name.
    const basis = receiptOf(false);
    expect(basis.formula_version).toBe(wayBack.DEBATE_SHAPE_V2_FORMULA_VERSION);
    expect(wayBack.isShapeReceiptV2(basis)).toBe(true);
    for (const formula_version of FORMULAS_NEW_TO_THIS_RELEASE) expect(wayBack.isShapeReceiptV2({ ...basis, formula_version })).toBe(false);
    expect(FORMULAS_NEW_TO_THIS_RELEASE).not.toContain(wayBack.DEBATE_SHAPE_V2_FORMULA_VERSION);
    expect(FORMULAS_NEW_TO_THIS_RELEASE.length).toBeGreaterThan(0);
  });
});

// The settings a way back may still hold: that release refuses a version whose debate shape row has a member it does not know.
describe(`the way back to ${wayBack.WAY_BACK_RELEASE}: the settings' debate shape row`, () => {
  const rowOf = (policy: Parameters<typeof debateShapePolicyRow>[0]) => debateShapePolicyRow(policy, "made up").valueJsonText;
  const strangeIn = (policy: Parameters<typeof debateShapePolicyRow>[0]) =>
    Object.keys(JSON.parse(rowOf(policy)) as Record<string, unknown>).filter((member) => !wayBack.DEBATE_SHAPE_POLICY_MEMBERS.includes(member));
  const live = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };

  it("off, by no word or by the word, is that release's own row, byte for byte; on, and the owner's false, hold a member it does not know", () => {
    // Both digests computed at 78fcd1745 by its own row writer.
    for (const [row, digest] of [[debateShapePolicyStartValues(), "481aaf2aac1af35a"], [live, "8ef8f5fc942577b7"]] as const) {
      const on = endGamePolicyFor(row, "on");
      for (const off of [row, endGamePolicyFor(row, null), endGamePolicyFor(on, "off")]) {
        expect(createHash("sha256").update(rowOf(off)).digest("hex").slice(0, 16)).toBe(digest);
        expect(strangeIn(off)).toEqual([]);
      }
      expect(strangeIn(on)).toEqual(["endGameAttackers"]);
      expect(strangeIn({ ...row, endGame: false })).toEqual(["endGame"]);
    }
  });
});

/**
 * Stage 2, Task 34: from here on the finished answer says what an open point would change and where a dig from it starts. The release to go back
 * to is then the FIRST PART of stage 2, 33cc8d2e17, which already knows both members. The two digests are those of its own packages/contract.
 */
describe("the way back to the first part of stage 2 (33cc8d2e17): it reads a finished answer that says what an open point would change and where to dig", () => {
  it("its shapes of the answer and of the notebook are this release's", () => {
    expect([digestOf(EndGameSchema), digestOf(NotebookSchema)]).toEqual(["10cd4c310136a369", "42f11b30c423915b"]);
  });

  it("they take the answer and the notebook as code finishes them now, whole; a finished answer is read from its row and never written again", () => {
    const entry = { path_id: "b1", path: "The formula", page: null, node_ids: [] };
    const { endGame, notebook } = finishEndGame({ askedFor: "A recipe", harm: false, buildsOn: null, standing: [], textsOfRef: new Map(), alwaysArgued: [],
      draft: { title: "Two-day panettone", parts: [{ heading: null, lines: [{ text: "Bake it.", state: "STILL_OPEN", other: null, why: null, rests_on: ["N1"] }] }], choices: [], entries: [],
        would_change: [{ entry: "N2", text: "The crumb would be richer." }], would_change_refused: ["N1"], why_this_version: "It holds.", stands_against: "", what_next: "Bake one.", checking_changed: null },
      notebook: NotebookSchema.parse({ v: 1, rests_on: [], written: null, entries: [{ ...entry, ref: "N1", kind: "SETTLED", status: "OPEN", text: "Butter: 180 g", attack: null, reason: null, other: "200 g" },
        { ...entry, ref: "N2", kind: "ATTACK", status: "NOT_ARGUED", text: "Rise it longer.", attack: "UNANSWERED", reason: "It is the schedule's.", leftover: "MISPLACED", belongs_to: "b2" }] }) });
    expect(endGame.open.map((item) => [item.would_change, item.dig])).toEqual([[null, { ref: "N1", path_id: "b1" }], ["The crumb would be richer.", { ref: "N2", path_id: "b2" }]]);
    // What the draft alone holds, which entries' lines were refused, is stored nowhere.
    expect(JSON.stringify([endGame, notebook])).not.toContain("would_change_refused");
    expect([EndGameSchema.parse(JSON.parse(JSON.stringify(endGame))), NotebookSchema.parse(JSON.parse(JSON.stringify(notebook)))]).toEqual([endGame, notebook]);
  });
});

/**
 * Stage 2, Task 35a: Start writes `held_rounds: true` into a thorough debate's stored ask, and half of its extra rounds wait for what is left open.
 * The first part of stage 2 reads the members of an ask by name (its result-debate.ts) and takes the rounds from the receipt alone (its index.ts:9108),
 * and neither the receipt's shape nor `buildShapePlan` changed since: a debate it takes over argues every round that was paid for, and nothing fails.
 */
describe("the way back to the first part of stage 2 (33cc8d2e17): a debate marked to hold rounds is argued whole there", () => {
  const PLUS = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };
  const shape = Object.freeze({ ...resolveDebateShapeV2(PLUS, "plus", { depthMode: "adaptive", scrutiny: "deep", answerLength: "standard", paths: 3, pathsSource: "MENU" }, 4),
    endGameAttackers: 2 });
  const basis = JSON.parse(JSON.stringify(computeStructuralCeilingBasis({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1,
    maxCooldownHoldsPerRun: 2, branchingFactor: 2, compositionSegmentCap: 3, fixedOrgansPerComposition: 5, reviewerCallsPerNode: 1, synthesizerMaxRounds: 3,
    evaluatorMaxRounds: 3, panelSize: 4, depth: 2, shapeV2: shape }))) as Record<string, unknown>;
  const mark = heldRoundsAskContractMember(basis);

  it("the mark is one more member, true and nothing else: every question that release asks of the ask has the same answer with it", () => {
    expect(mark).toEqual({ held_rounds: true });
    const lines = PurposeLinesSchema.parse({ answers: [{ question: "What should the debate give you?", answer: "A recipe", result: true, brief: "A recipe." }] });
    for (const ask of [{}, { own_examples: true }, { dig_run: true, dig_end_game: "OWN", dig_on_page: true }]) {
      const asked = (askContract: Record<string, unknown>) => [digRunOfAskContract(askContract), digEndGameOfAskContract(askContract), digOnPageOfAskContract(askContract),
        readsOwnExamplesOf(askContract), resultDebateOf({ pathsSource: "MENU", askContract, lines, receiptResult: true })];
      expect(asked({ ...ask, ...mark })).toEqual(asked(ask));
    }
  });

  it("the receipt says the rounds that were paid for, holds no word of the mark, and is read there; its plan from it argues all of them", () => {
    expect(basis).toMatchObject({ shape: { scrutiny_rounds_per_point: 2, scrutiny_points_per_debate: 6 } });
    expect(JSON.stringify(basis)).not.toContain("held");
    expect(isShapeReceiptV2(basis)).toBe(true);
    const paths = [1, 2, 3].map((pathNo): PathsRunPath => ({ pathNo, pathId: `b${String(pathNo)}` as PathsRunPath["pathId"], title: "T", question: "Q?", viewpoints: [], ownWords: [], gapPoints: [] }));
    const plan = { positions: shapePositionsFromPaths(paths, shape.pointsPerPath), depth: 2, scrutiny: { roundsPerPoint: 2, pointsPerDebate: 6 }, cross: false };
    const there = buildShapePlan(plan);
    expect(there.scrutiny).toMatchObject({ roundsPerNode: 2, nodesPerDebate: 6, count: 24 });
    // Taken back by this release after that one argued a held round: every round is kept, so nothing the person paid for is left unused.
    const chosen = Array.from({ length: 6 }, (_one, at) => ({ position: at, rootIndex: at % 3 }));
    const last = buildScrutinyLegs({ plan: there, depth: 2, selected: chosen }).at(-1)!.callSiteKey;
    expect(buildKeptShapePlan(plan, 1, [last])).toEqual(there);
    expect(buildKeptShapePlan(plan, 1, []).scrutiny.count).toBe(12);
  });
});

/**
 * Stage 2, Task 33b: a dig's finds come into the notes item by item. The first part of stage 2 reads such notes whole (their form is its own, above).
 * Stage 1 reads none that hold a page's example, a refused objection or anything left over, as the release guide's stop point says: its next dig there goes
 * on from the newest notes it does read, the first ones of a debate it wrote itself, and takes in the paths' words from the tree.
 */
describe("the way back from notes a dig's finds came into", () => {
  const STAGE_ONE_MEMBERS = ["attack", "kind", "node_ids", "page", "path", "path_id", "reason", "ref", "status", "text"];
  const entry = { page: null, node_ids: [], attack: null, reason: null };
  const ofStageOne = NotebookSchema.parse({ v: 1, rests_on: [], written: null, entries: [{ ...entry, ref: "N1", kind: "SETTLED", status: "SETTLED", path_id: "b1", path: "The formula", text: "Butter: 180 g" },
    { ...entry, ref: "N2", kind: "SETTLED", status: "SETTLED", path_id: "b2", path: "The schedule", text: "Butter: 200 g" }] });
  const unknownToStageOne = (notebook: Notebook) => [...new Set(notebook.entries.flatMap((one) => [...Object.keys(one).filter((key) => !STAGE_ONE_MEMBERS.includes(key)), ...(one.kind === "CONFLICT" ? ["CONFLICT"] : [])]))].sort();
  const dig = { pathId: "b1", path: "The formula", settled: ["It holds."], stillOpen: null, nodeIds: ["d-1"] };
  const settles = { items: [{ item: "Butter: 190 g", rests_on: [], disputed: false, other: null }], not_taken: [], nothing_settled: null };
  const page = { pageId: "page-1", rank: 1, title: "A recipe", site: "bakery.example", date: null, readDepth: "whole" as const };

  it("with the dig's items, a disagreement and an example the first part of stage 2 reads them whole; stage 1 does not", () => {
    const notes = notebookAfterDig(ofStageOne, { ...dig, settles, packs: [{ dig: "77777777-7777-4777-8777-777777777777", links: new Map(), cited: new Set(),
      pack: { pathRef: "b1", pages: [page], extracts: [{ label: "S1-1", pageId: "page-1", quote: "Mix, rest, bake.", example: true }] } }] });
    expect(NotebookSchema.parse(JSON.parse(JSON.stringify(notes)))).toEqual(notes);
    expect(unknownToStageOne(notes)).toEqual(["CONFLICT", "about", "extract", "leftover"]);
    // The notes before it are untouched, and stage 1's own.
    expect(unknownToStageOne(ofStageOne)).toEqual([]);
  });

  // Task 26d: an AI may give a refused item of up to 400 characters whole; what is kept of it is what every release before reads.
  it("an item over 200 characters that went is kept within the form of the first part of stage 2 (33cc8d2e17), in the row and in the notes", () => {
    // That release's own form: its file and the limits it reads are the same there, byte for byte.
    expect(digestOf(PathSettlesSchema)).toBe("1f3d06b8e0d95845");
    const long = `${"Bake the loaf slowly on the lowest shelf of the oven ".repeat(5)}until it is dry.`;
    const before = PathSettlesSchema.parse({ items: [{ item: long, rests_on: [], disputed: false, other: null }, settles.items[0]!], not_taken: [], nothing_settled: null });
    const row = settlesOfRewrite({ items: [settles.items[0]!], not_taken: [{ point: "P3", what: long, why: "It dries out.", path: null }], nothing_settled: null } as never, new Map([["P3", "d-1"]]),
      { kind: "ITEMS", settles: before }, () => undefined, true)!;
    expect(PathSettlesSchema.parse(JSON.parse(JSON.stringify(row)))).toEqual(row);
    expect([row.items.length, row.not_taken.length, row.not_taken[0]!.what.length < 200]).toEqual([1, 1, true]);
    const notes = notebookAfterDig({ ...ofStageOne, entries: [{ ...ofStageOne.entries[0]!, text: long }, ofStageOne.entries[1]!] }, { ...dig, settles: row });
    expect(NotebookSchema.parse(JSON.parse(JSON.stringify(notes)))).toEqual(notes);
    expect(notes.entries.filter((one) => one.status === "SET_ASIDE").map((one) => [one.what, one.reason])).toEqual([[row.not_taken[0]!.what, "It dries out."]]);
  });

  it("where the dig brought nothing of these, stage 1 reads them as ever", () => {
    const agreeing = { ...ofStageOne, entries: ofStageOne.entries.slice(0, 1) };
    for (const now of [settles, null]) expect(unknownToStageOne(notebookAfterDig(agreeing, { ...dig, settles: now }))).toEqual([]);
    expect(unknownToStageOne(notebookAfterDig(ofStageOne, dig))).toEqual([]);
  });
});

/**
 * Stage 2, Task 36: after a person's own dig the changed lines carry their mark, and the open point it settled is kept as argued. Both releases read the
 * notes and the answer as rows they already know; stage 1, the notes only where they hold nothing left over (the block above).
 */
describe("the way back from a dig that closed an open point and marked what it changed", () => {
  const entry = { page: null, node_ids: [], attack: null, reason: null, path_id: null, path: null };
  const notes = NotebookSchema.parse({ v: 1, rests_on: [], written: null, entries: [{ ...entry, ref: "N1", kind: "GAP", status: "OPEN", text: "Nobody checked the salt." },
    { ...entry, ref: "N2", kind: "CONFLICT", status: "NOT_ARGUED", text: "Butter: 180 g / 200 g", leftover: "CONFLICT" }] });
  const reads = (value: Notebook) => expect(NotebookSchema.parse(JSON.parse(JSON.stringify(value)))).toEqual(value);

  it("the first part of stage 2 (33cc8d2e17) reads the closed points, its own form of the notes; the newer release takes them back and lists neither", () => {
    let closed: Notebook = notes;
    for (const text of ["Nobody checked the salt.", "Butter: 180 g / 200 g"]) closed = notebookWithPointClosed(closed, new Set(refsOfPoint(closed, { path_id: null, text })), "It is settled now.");
    expect(closed.entries.map((one) => [one.status, one.argument ?? null])).toEqual([["ARGUED", null], ["ARGUED", "It is settled now."]]);
    reads(closed);
  });

  it("and the author's notes a visitor's dig came into, closed point and refused idea with it", () => {
    const visitors = NotebookSchema.parse({ v: 1, rests_on: [], written: null, entries: [{ ...entry, ref: "N1", kind: "GAP", status: "ARGUED", text: "Nobody checked the salt." },
      { ...entry, ref: "N2", kind: "ATTACK", status: "SET_ASIDE", text: "Less salt: it bakes flat.", what: "Less salt", attack: "UNANSWERED", reason: "It bakes flat.", path_id: "b1", path: "The formula" }] });
    const taken = notebookWithPublicDig(notes, visitors, "b1");
    expect(taken.entries.map((one) => [one.text, one.status])).toEqual([["Nobody checked the salt.", "ARGUED"], ["Butter: 180 g / 200 g", "NOT_ARGUED"], ["Less salt: it bakes flat.", "SET_ASIDE"]]);
    reads(taken);
  });

  // Stage 1 refuses an answer with such a line, as it does one with a point to dig (below): it serves the stored text.
  it("the mark on a line is a member of that release's answer; the plain text, which is all stage 1 serves of such an answer, says nothing of it", () => {
    const after: EndGame = { ...END_GAME, parts: [{ heading: "Ingredients", lines: [{ ...END_GAME.parts[0]!.lines[0]!, text: "Flour: 550 g" }] }] };
    const marked = withChangedLines(after, END_GAME, { refs: new Set(["N1"]), rests_on: [{ part: 0, line: 0, refs: ["N1"] }] });
    expect(marked.parts[0]!.lines[0]).toMatchObject({ text: "Flour: 550 g", changed: true });
    expect(EndGameSchema.parse(JSON.parse(JSON.stringify(marked)))).toEqual(marked);
    expect(endGamePlainTexts(marked)).toEqual(endGamePlainTexts(after));
  });
});

/**
 * The way back to STAGE 1 (8abc4fc320), which does not know where a dig from an open point starts. Its form of a finished answer is this
 * release's without the three members stage 2 added; it is worked out here, not copied, and held to the digest of stage 1's own packages/contract.
 */
describe("the way back to stage 1 (8abc4fc320): a finished answer with an open point a person can dig is only its plain text there", () => {
  const openPoint = EndGameSchema.shape.open.element;
  const StageOneEndGameSchema = EndGameSchema.omit({ shortened: true }).extend({ open: z.array(openPoint.omit({ dig: true })) });
  const POINT = { text: "Rise it longer.", mark: "NOT_CHECKED", would_change: "The crumb would be richer." } as const;
  const own: EndGame = { ...END_GAME, open: [{ ...POINT, dig: { ref: "N2", path_id: "b2" } }] };

  it("the form worked out here is stage 1's own", () => {
    const form = structureOf(StageOneEndGameSchema) as unknown as { properties: { parts: { items: { properties: { lines: { items: { properties: Record<string, unknown> } } } } } } };
    // The third member stands on a line, whose form cannot be cut in zod. Without it the form is stage 1's, so an answer that marks a line (Task 36) is
    // one stage 1 refuses, as it refuses one with a point to dig.
    const line = form.properties.parts.items.properties.lines.items.properties;
    expect(line.changed).toEqual({ type: "boolean", const: true });
    delete line.changed;
    expect(valueDigestOf(form)).toBe("2f8c5fc8121cafaf");
  });

  it("it refuses the answer for that one member; one without such a point, or as a public page first gets it, is read", () => {
    expect(EndGameSchema.parse(own)).toEqual(own);
    const refused = StageOneEndGameSchema.safeParse(own);
    expect(refused.error?.issues.map((issue) => [issue.code, issue.path, "keys" in issue ? issue.keys : null])).toEqual([["unrecognized_keys", ["open", 0], ["dig"]]]);
    for (const read of [{ ...own, open: [POINT] }, { ...own, open: [] }, publicEndGameOf(own)]) expect(StageOneEndGameSchema.safeParse(read).success).toBe(true);
    // A version written after a dig keeps the place beside the page, so stage 1 refuses that one too.
    expect(StageOneEndGameSchema.safeParse(versionPieceFrom(own, NotebookSchema.parse({ v: 1, rests_on: [], written: null, entries: [] })).end_game).success).toBe(false);
  });

  // Stage 2, Task 31f: a page published now keeps, of each open point, the path it belongs to. What a dig there starts from is read by both releases' runners.
  it("the first dig on a page published now, whose answer has an open point of a path: what it starts from holds no member stage 1 does not know, nor one the first part refuses", () => {
    const ofPage: EndGame = { ...END_GAME, open: [{ ...POINT, dig: { ref: null, path_id: "b2" } }, { ...POINT, text: "Nobody checked the salt." }] };
    const seeded = PublicDebateSchema.parse(seedPublicDebates()[0]);
    const { contributions: _c, main_answer_update: _m, reports: _r, ...first } = seeded;
    const page = PublicDebateSchema.parse({ ...first, answer: { ...first.answer, summary_segments: endGamePlainTexts(ofPage).map((text) => ({ text })) } });
    const piece = PublicEndGamePieceSchema.parse({ v: 1, end_game: ofPage, settled: {}, notebook: publicNotebookOf(page, publicEndGameOf(ofPage), {}, {}) });
    const read = mergedPublicPage(page, { updates: [], reports: [], open: (envelope) => envelope, pieces: new Map([["first", piece]]) as never, forDig: { hadEndGame: true } });
    const base = JSON.parse(JSON.stringify(publicMaterialOf(read.debate, { now: new Date("2026-12-25T10:00:00.000Z"), endGameBase: read.endGameBase ?? null }).end_game_base)) as { end_game: EndGame; notebook: Notebook };
    // The piece itself stage 1 refuses, for that one member: its page is plain text there (the guide's "A person's own debates" says the same of theirs).
    expect(StageOneEndGameSchema.safeParse(piece.end_game).error?.issues.map((issue) => "keys" in issue ? issue.keys : null)).toEqual([["dig"]]);
    expect(StageOneEndGameSchema.parse(base.end_game)).toEqual(publicEndGameOf(ofPage));
    expect(Object.keys(base).sort()).toEqual(["end_game", "notebook"]);
    const members = [...new Set(base.notebook.entries.flatMap((entry) => Object.keys(entry)))].sort();
    expect(members).toEqual(["attack", "kind", "node_ids", "page", "path", "path_id", "reason", "ref", "status", "text"]);
    expect(base.notebook.entries.map((entry) => entry.kind)).not.toContain("CONFLICT");
    // The first part's own shapes of both (its digests are held above).
    expect([EndGameSchema.parse(base.end_game), NotebookSchema.parse(base.notebook)]).toEqual([base.end_game, base.notebook]);
  });

  // Stage 1 reads an answer it refuses as none (its packages/db `readEndGame`); what is served then is decided by `endGameMembersOf`, whose rule is unchanged since.
  it("what is served then is the stored text, whole and in plain words, with the advice line where the answer had it; no error", async () => {
    const served = (harm: boolean) => endGameMembersOf({ runHasEndGame: async () => true, readEndGame: async () => StageOneEndGameSchema.safeParse(own).data ?? null,
      readPurposeLines: async () => ({ answers: [{ question: "What should the debate give you?", answer: "A recipe", result: true, brief: "A recipe." }], ...(harm ? { harm: true as const } : {}) }) }, { runId: "3f0f3b52-6d0c-4e55-9d5e-0a1b2c3d4e5f", branches: branchesFixture(3), version: "first",
      text: endGamePlainTexts(own), legacyAsker: false, dig: false });
    expect([await served(true), await served(false)]).toEqual([{ advice_line: true }, {}]);
    const paragraphs = endGamePlainTexts(own).flatMap((text) => text.split("\n\n"));
    expect(paragraphs).toEqual(["Two-day panettone", "Ingredients", "Flour: 500 g", "It rises slowly.", "Bake one.", "Rise it longer. — The crumb would be richer."]);
    // Its own page puts the debate's story first, as the release before it did (apps/ui/lib/v4/mapModel.ts, the same lines in all three): with a
    // short summary the thing itself is not on the page; without one its paragraphs are.
    const stored = { composed_text: endGamePlainTexts(own).map((text) => ({ text })) } as unknown as Parameters<typeof wayBack.privatePageWords>[0];
    expect(wayBack.privatePageWords(stored, storyOf("READY"))).toMatchObject({ summary: "The AIs agree on a short bake.", fallbackText: null });
    expect(wayBack.privatePageWords(stored, null)).toMatchObject({ summary: null, fallbackText: paragraphs.join("\n\n") });
  });
});
