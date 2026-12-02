// WHAT A DIG GIVES BACK: the result word's one rule, the v4 path writer's reply checks, the update's "moved" checks, the material that
// tells the writer what the dig was for, the report's dossier that marks dug cards and what is open now, and the reads' "what would change
// the answer now". Pure: no database, no vendor.
import { describe, expect, it } from "vitest";
import {
  DIG_RESULTS, DigStillOpenSchema, MainAnswerVersionSchema, OwnerPublicChangesSchema, PathRewriteSchema, PublicContributionSchema, digResultOf, openNowOf,
  type PublicContribution, type PublicDebate
} from "@debateai/contract";
import {
  ANSWER_UPDATE_MOVED_LINES, DUG_POINT_REPEAT_MIN_WORDS, PATH_REWRITE_CHECKER_V3_INSTRUCTION, PATH_REWRITE_CHECKER_V4_INSTRUCTION, PATH_REWRITE_CHECKER_V4_LINE,
  PATH_REWRITE_REPLY_ISSUES, PATH_REWRITE_V4_PURPOSE_PARAGRAPH, PATH_REWRITE_V4_RESULT_PARAGRAPH, PATH_REWRITE_WRITER_V3_INSTRUCTION,
  PATH_REWRITE_WRITER_V4_INSTRUCTION, PATH_REWRITE_WRITER_V4_PROMPT_CONTRACT, PathRewriteReplySchema, PathRewriteReplyV4Schema, REPORT_REPLY_ISSUES,
  REPORT_STORY_CHECKER_V2_INSTRUCTION, REPORT_STORY_CHECKER_V3_CRITERION, REPORT_STORY_CHECKER_V3_INSTRUCTION, REPORT_STORY_V3_DIGS_PARAGRAPH,
  REPORT_STORY_WRITER_V2_INSTRUCTION, REPORT_STORY_WRITER_V3_INSTRUCTION, SHORT_ANSWER_REPEAT_MIN_WORDS, answerUpdateDraftOf, answerUpdateIssues,
  answerUpdateV1Contract, pathRewriteReplyIssues, reportAnswerV6Contract, restatesTheDugPoint, sentencesOf, type PathRewriteDraft, type PathRewriteIndex
} from "@debateai/story";
import { debateOpenNowOf } from "../../packages/serve/src/path-rewrites.js";
import { publicDigResultsOf, ownerPublicChangesOf } from "../../apps/api/src/public-tree.js";
import { buildInvestigationDossier, dossierFieldsOf, withThisDig } from "../../apps/runner/src/investigation-dossier.js";
import { resultOfRewrite } from "../../apps/runner/src/path-change.js";
import { buildPathRewriteMaterial, dugPointOf } from "../../apps/runner/src/path-rewrite-material.js";
import { contentOf } from "../../apps/runner/src/path-rewrite.js";
import { ROOT, investigationInput, readyDig } from "../support/investigation-close-world.js";
import { AI_PICK, dig, storyParentPath } from "../support/path-rewrite-world.js";

const OPEN = Object.freeze({ text: "Whether the security services would stay united in a regime crisis.",
  would_settle: "Accounts of how the services behaved in earlier crises." });
const CARD = "The conclusion would change a lot depending on the kind of defeat.";

describe("the result word: one rule, decided by code", () => {
  it("has three words", () => {
    expect(DIG_RESULTS).toEqual(["SETTLED", "NARROWED", "UNMOVED"]);
  });
  it("a narrower point left open is NARROWED, whatever else the dig did", () => {
    expect(digResultOf({ settled: "Collapse is the least likely.", stillOpen: OPEN, reallyChanged: true })).toBe("NARROWED");
    expect(digResultOf({ settled: null, stillOpen: OPEN, reallyChanged: false })).toBe("NARROWED");
  });
  it("something settled and nothing left open is SETTLED, also when code finds the path's words did not move (the writer's checked sentence wins)", () => {
    expect(digResultOf({ settled: "Collapse is the least likely of the three.", stillOpen: null, reallyChanged: true })).toBe("SETTLED");
    expect(digResultOf({ settled: "Collapse is the least likely of the three.", stillOpen: null, reallyChanged: false })).toBe("SETTLED");
  });
  it("nothing settled, nothing open, the path really changed: NARROWED", () => {
    expect(digResultOf({ settled: "", stillOpen: null, reallyChanged: true })).toBe("NARROWED");
  });
  it("nothing settled, nothing open, the path did not really change: UNMOVED", () => {
    expect(digResultOf({ settled: null, stillOpen: null, reallyChanged: false })).toBe("UNMOVED");
    expect(digResultOf({ settled: "   ", stillOpen: null, reallyChanged: false })).toBe("UNMOVED");
  });
  it("a path a dig made from a card has no earlier text to compare: its word rests on what was settled and left open alone", () => {
    const card = { line: CARD, summary: null, fate: "SET_ASIDE" as const, newPath: true as const };
    expect(resultOfRewrite(card, { line: "A whole new line about three kinds of defeat.", summary: "A summary.", fate: "PARTLY_HELD", settled: "", still_open: null }))
      .toBe("UNMOVED");
    expect(resultOfRewrite(card, { line: "x", summary: "y", fate: "HELD_UP", settled: "", still_open: OPEN })).toBe("NARROWED");
    // An existing path: code's own measure of its words counts.
    const path = { line: "Yes: a second pier would cut the queues.", summary: null, fate: "HELD_UP" as const };
    expect(resultOfRewrite(path, { line: "Yes: a second pier would cut the queues.", summary: "s", fate: "HELD_UP", settled: "", still_open: null })).toBe("UNMOVED");
    expect(resultOfRewrite(path, { line: "No: winter ridership halves.", summary: "s", fate: "FELL", settled: "", still_open: null })).toBe("NARROWED");
  });
});

describe("the v4 writer's words: v3's, with what the dig was for and what it gave back", () => {
  it("adds the purpose paragraph second and the result paragraph after the one on what became of the path; nothing else moves", () => {
    const v3 = PATH_REWRITE_WRITER_V3_INSTRUCTION.split("\n\n");
    const v4 = PATH_REWRITE_WRITER_V4_INSTRUCTION.split("\n\n");
    expect(v4).toHaveLength(v3.length + 2);
    expect(v4[1]).toBe(PATH_REWRITE_V4_PURPOSE_PARAGRAPH);
    const fateAt = v3.findIndex((paragraph) => paragraph.startsWith("Say what became of the path:"));
    expect(v4[fateAt + 2]).toBe(PATH_REWRITE_V4_RESULT_PARAGRAPH);
    expect(v4.filter((paragraph) => paragraph !== PATH_REWRITE_V4_PURPOSE_PARAGRAPH && paragraph !== PATH_REWRITE_V4_RESULT_PARAGRAPH)).toEqual(v3);
    expect(PATH_REWRITE_CHECKER_V4_INSTRUCTION.replace(`${PATH_REWRITE_CHECKER_V4_LINE}\n`, "")).toBe(PATH_REWRITE_CHECKER_V3_INSTRUCTION);
    expect(PATH_REWRITE_WRITER_V4_PROMPT_CONTRACT.answerForm).toContain("\"still_open\": { \"text\": non-empty string, \"would_settle\": non-empty string } | null");
    expect(PATH_REWRITE_WRITER_V4_PROMPT_CONTRACT.answerForm).toContain("never SET_ASIDE");
  });
  it("the story v3 adds one paragraph and its check one criterion; the update's writers are the v6 writers' words and the moved lines", () => {
    const v2 = REPORT_STORY_WRITER_V2_INSTRUCTION.split("\n\n");
    expect(REPORT_STORY_WRITER_V3_INSTRUCTION.split("\n\n")).toEqual([...v2.slice(0, 2), REPORT_STORY_V3_DIGS_PARAGRAPH, ...v2.slice(2)]);
    expect(REPORT_STORY_CHECKER_V3_INSTRUCTION.replace(REPORT_STORY_CHECKER_V3_CRITERION, "")).toBe(REPORT_STORY_CHECKER_V2_INSTRUCTION);
    for (const followUps of [false, true]) {
      for (const later of [false, true]) {
        expect(answerUpdateV1Contract({ followUps, later }).instruction).toBe(`${reportAnswerV6Contract({ followUps, later }).instruction}\n\n${ANSWER_UPDATE_MOVED_LINES}`);
      }
    }
  });
});

/* ----------------------------------------------------------------- the v4 reply checks */

const INDEX: PathRewriteIndex = Object.freeze({ pointRefs: new Set(["P1", "P2"]), digPathRefs: ["D1"], personWords: false, version: "v4" as const,
  dugText: CARD, newPath: true });
function reply(over: Partial<PathRewriteDraft> = {}): PathRewriteDraft {
  return Object.freeze({ line: "Three kinds of defeat lead to different futures.", summary: "An orderly retreat is the likeliest of the three.",
    what_changed: [{ text: "The dig weighed the three kinds against each other.", rests_on: ["P1"] }], fate: "PARTLY_HELD" as const, view: null,
    dig_paths: [{ position_ref: "D1", line: "An orderly retreat is likeliest.", fate: "HELD_UP" as const }], settled: "", still_open: null, ...over });
}
const codesOf = (draft: PathRewriteDraft, index: PathRewriteIndex = INDEX) => pathRewriteReplyIssues(draft, index).map((issue) => issue.message);

describe("code's checks of a v4 reply", () => {
  it("passes a reply that settled something and left a narrower point open", () => {
    expect(codesOf(reply({ settled: "A collapse of authority is the least likely of the three.", still_open: OPEN }))).toEqual([]);
  });
  it("refuses more than two sentences settled", () => {
    expect(codesOf(reply({ settled: "One. Two. Three." }))).toEqual([PATH_REWRITE_REPLY_ISSUES.settledTooLong]);
    expect(sentencesOf("One. Two.")).toHaveLength(2);
  });
  it("refuses a still-open point, or a settled sentence, that says the dug point again", () => {
    expect(codesOf(reply({ still_open: { text: CARD, would_settle: "More data." } }))).toEqual([PATH_REWRITE_REPLY_ISSUES.repeatsTheDugPoint]);
    expect(codesOf(reply({ still_open: { text: `As before: ${CARD.toUpperCase()}`, would_settle: "More data." } }))).toEqual([PATH_REWRITE_REPLY_ISSUES.repeatsTheDugPoint]);
    expect(codesOf(reply({ settled: `${CARD} Nothing else.` }))).toEqual([PATH_REWRITE_REPLY_ISSUES.repeatsTheDugPoint]);
    // A narrower point that shares words, but is not the point again, passes.
    expect(codesOf(reply({ still_open: OPEN }))).toEqual([]);
  });
  it("refuses 'set aside' on a path the dig made from a card, and allows it on an existing path", () => {
    expect(codesOf(reply({ fate: "SET_ASIDE" }))).toEqual([PATH_REWRITE_REPLY_ISSUES.newPathSetAside]);
    expect(codesOf(reply({ fate: "SET_ASIDE" }), { ...INDEX, newPath: false })).toEqual([]);
  });
  it("refuses a ref in the new prose", () => {
    expect(codesOf(reply({ settled: "P1 settles it." }))).toEqual([PATH_REWRITE_REPLY_ISSUES.refInProse]);
    expect(codesOf(reply({ still_open: { text: "Whether D1 holds in winter.", would_settle: "Counts." } }))).toEqual([PATH_REWRITE_REPLY_ISSUES.refInProse]);
  });
  it("the repeat rule is the short answer's: six words at least", () => {
    expect(DUG_POINT_REPEAT_MIN_WORDS).toBe(SHORT_ANSWER_REPEAT_MIN_WORDS);
    expect(restatesTheDugPoint("It depends.", "It depends on the kind of defeat.")).toBe(false);
    expect(restatesTheDugPoint("It depends on the kind of defeat.", "Well: it depends on the kind of defeat, as said.")).toBe(true);
  });
  it("the forms: v3 refuses the new members, v4 needs both", () => {
    const body = reply({ settled: "x", still_open: null });
    expect(PathRewriteReplySchema.safeParse(body).success).toBe(false);
    expect(PathRewriteReplyV4Schema.safeParse(body).success).toBe(true);
    const { settled: _settled, ...withoutSettled } = body;
    expect(PathRewriteReplyV4Schema.safeParse(withoutSettled).success).toBe(false);
    expect(DigStillOpenSchema.safeParse({ text: "x" }).success).toBe(false);
  });
});

describe("the material tells the v4 writer what the dig was for", () => {
  const question = dig().question;
  it("a card made into a path: marked new with no fate, and the card as the point dug", () => {
    const parent = storyParentPath({ positionRef: "added:w", line: CARD, fate: "SET_ASIDE", points: [], extracts: [], newPath: true });
    const dug = dugPointOf({ positionRef: "added:w", parent, picks: [AI_PICK] });
    expect(dug).toEqual({ kind: "WOULD_CHANGE", text: CARD });
    const built = buildPathRewriteMaterial({ question, parent, picks: [AI_PICK], digPaths: [], version: "v4", dug, digQuestion: "Which kind of defeat is likeliest?" });
    if (built.kind !== "BUILT") throw new Error("not built");
    const fields = new Map(built.material.writer.map((entry) => [entry.name, entry.content]));
    expect(JSON.parse(fields.get("path")!)).toEqual({ new: true, line: CARD, points: [], sources: [] });
    expect(JSON.parse(fields.get("dug")!)).toEqual({ kind: "what would change the answer", text: CARD });
    expect(fields.get("dig_question")).toBe("Which kind of defeat is likeliest?");
    expect(built.material.index).toMatchObject({ version: "v4", newPath: true, dugText: CARD });
  });
  it("v3 (a climb's) is the material as before: no dug field, the fate kept, no new mark", () => {
    const parent = storyParentPath({ newPath: true });
    const built = buildPathRewriteMaterial({ question, parent, picks: [AI_PICK], digPaths: [], dug: { kind: "POINT", text: AI_PICK.text } });
    if (built.kind !== "BUILT") throw new Error("not built");
    const fields = new Map(built.material.writer.map((entry) => [entry.name, entry.content]));
    expect(fields.has("dug")).toBe(false);
    expect(JSON.parse(fields.get("path")!)).toMatchObject({ fate: "HELD_UP" });
    expect(JSON.parse(fields.get("path")!)).not.toHaveProperty("new");
    expect(built.material.index.version).toBeUndefined();
  });
  it("one pick is a point under a path; several picks the whole path", () => {
    const parent = storyParentPath();
    expect(dugPointOf({ positionRef: parent.positionRef, parent, picks: [AI_PICK] })).toEqual({ kind: "POINT", text: AI_PICK.text });
    expect(dugPointOf({ positionRef: parent.positionRef, parent, picks: [AI_PICK, AI_PICK] })).toEqual({ kind: "PATH", text: parent.line });
  });
  it("the sealed text keeps the word code decided and the writer's two parts, and none on an empty settled", () => {
    const content = contentOf(reply({ settled: "Collapse is least likely.", still_open: OPEN }), new Map([["P1", "n1"]]), new Map([["D1", "b1@x"]]), "NARROWED");
    expect(content).toMatchObject({ result: "NARROWED", settled: "Collapse is least likely.", still_open: OPEN });
    const plain = contentOf(reply(), new Map([["P1", "n1"]]), new Map([["D1", "b1@x"]]), "UNMOVED");
    expect(plain).toMatchObject({ result: "UNMOVED" });
    expect(plain).not.toHaveProperty("settled");
    expect(plain).not.toHaveProperty("still_open");
  });
});

/* ----------------------------------------------------------------- the update's "moved" */

describe("code's checks of a main-answer update", () => {
  const index = Object.freeze({ refs: new Set(["A1"]), cardRefs: ["G1"], update: { addsPath: true, dugText: CARD } });
  const update = (over: Record<string, unknown> = {}) => ({ segments: [{ text: "Build it for rush hour.", rests_on: ["A1"] }],
    moved: "The answer now limits the pier to rush hour.", settled: "", still_open: null, ...over }) as Parameters<typeof answerUpdateIssues>[0];
  it("passes one sentence that says what moved", () => {
    expect(answerUpdateIssues(update(), index)).toEqual([]);
  });
  it("refuses two sentences moved, a ref in it, and for a dig that added a path its card said again", () => {
    expect(answerUpdateIssues(update({ moved: "One. Two." }), index).map((issue) => issue.message)).toEqual([REPORT_REPLY_ISSUES.movedTooLong]);
    expect(answerUpdateIssues(update({ moved: "G1 moved it." }), index).map((issue) => issue.message)).toEqual([REPORT_REPLY_ISSUES.refInProse]);
    expect(answerUpdateIssues(update({ still_open: { text: CARD, would_settle: "x" } }), index).map((issue) => issue.message))
      .toEqual([REPORT_REPLY_ISSUES.repeatsTheDugPoint]);
  });
  it("for a dig that added no path, the two parts are none whatever the reply said", () => {
    const other = { ...index, update: { addsPath: false, dugText: null } };
    expect(answerUpdateIssues(update({ still_open: { text: CARD, would_settle: "x" } }), other)).toEqual([]);
    expect(answerUpdateDraftOf(update({ settled: "Something.", still_open: OPEN }), other)).toMatchObject({ settled: "", still_open: null });
  });
  it("the update's material names the dig right before the length line; the shared fields are the same bytes", () => {
    const built = buildInvestigationDossier(investigationInput());
    if (built.kind !== "BUILT") throw new Error("not built");
    const wrapped = withThisDig(built.material, { ref: "G2", addsPath: true, dug: { kind: "what would change the answer", text: CARD } });
    const names = wrapped.answerWriter.map((entry) => entry.name);
    expect(names.indexOf("this_dig")).toBe(names.indexOf("answer_length") - 1);
    expect(JSON.parse(wrapped.answerWriter.find((entry) => entry.name === "this_dig")!.content)).toEqual({ ref: "G2", adds_path: true,
      dug: { kind: "what would change the answer", text: CARD } });
    expect(wrapped.answerWriter.slice(0, dossierFieldsOf(built).length)).toEqual(dossierFieldsOf(built));
    expect(wrapped.index.update).toEqual({ addsPath: true, dugText: CARD });
  });
});

/* ----------------------------------------------------------------- the report's dossier */

describe("the report's dossier marks the dug cards and what is open now", () => {
  const CARD_DIG = "99999999-0000-4000-8000-000000000001";
  const cardDig = readyDig({ runId: CARD_DIG, positionRef: null, finishedAt: "2026-10-31T13:00:00.000Z", rewrite: null,
    picks: Object.freeze([Object.freeze({ text: "Falling ridership would change it.", by: "AI_SUGGESTION" as const })]),
    card: Object.freeze({ place: "w", text: "Falling ridership would change it." }),
    result: Object.freeze({ result: "NARROWED" as const, settled: "Ridership falls only in winter.", stillOpen: OPEN }) });
  const fieldsOf = (input: ReturnType<typeof investigationInput>) => {
    const built = buildInvestigationDossier(input);
    if (built.kind !== "BUILT") throw new Error("not built");
    return new Map(dossierFieldsOf(built).map((entry) => [entry.name, entry.content]));
  };
  it("a dossier with no dig result is the same bytes as before: no open_now, no dug marks", () => {
    const fields = fieldsOf(investigationInput());
    expect(fields.has("open_now")).toBe(false);
    expect(fields.get("first_debate")).not.toContain("would_change_dug_by");
    expect(fields.get("follow_ups")).not.toContain("dug_card");
  });
  it("the card dug for what would change the answer is named, the dig's result is on its card, and open_now holds the narrower point instead", () => {
    const fields = fieldsOf(investigationInput({ digs: [...investigationInput().digs, cardDig] }));
    const first = JSON.parse(fields.get("first_debate")!) as { answer: { would_change: string; would_change_dug_by?: string } };
    const cards = JSON.parse(fields.get("follow_ups")!) as Array<{ ref: string; dug_card?: unknown; result?: string; settled?: string; still_open?: unknown }>;
    const card = cards.find((entry) => entry.dug_card !== undefined)!;
    expect(first.answer.would_change_dug_by).toBe(card.ref);
    expect(card).toMatchObject({ dug_card: { kind: "what would change the answer", text: "Falling ridership would change it." }, result: "NARROWED",
      settled: "Ridership falls only in winter.", still_open: OPEN });
    expect(JSON.parse(fields.get("open_now")!)).toEqual([{ point: OPEN.text, would_settle: OPEN.would_settle, left_by: card.ref }]);
  });
  it("a narrower point a later dig dug from is no longer open; with no card dug, what would change the answer stays open", () => {
    const pathDig = readyDig({ result: Object.freeze({ result: "NARROWED" as const, settled: null, stillOpen: OPEN }) });
    const fields = fieldsOf(investigationInput({ digs: [pathDig] }));
    expect(JSON.parse(fields.get("open_now")!)).toEqual([{ point: OPEN.text, would_settle: OPEN.would_settle, left_by: "G1" },
      { point: "Falling ridership would change it.", card: "what would change the answer" }]);
    const below = readyDig({ runId: "99999999-0000-4000-8000-000000000002", parentRunId: pathDig.runId, positionRef: "dddddddd-0000-4000-8000-000000000001",
      level: 2, finishedAt: "2026-10-31T14:00:00.000Z", picks: Object.freeze([Object.freeze({ text: OPEN.text, by: "AI_SUGGESTION" as const })]) });
    const after = fieldsOf(investigationInput({ digs: [pathDig, below] }));
    expect(JSON.parse(after.get("open_now")!)).toEqual([{ point: "Falling ridership would change it.", card: "what would change the answer" }]);
  });
});

/* ----------------------------------------------------------------- the reads */

describe("what would change the answer now, in the reads", () => {
  const contribution = (over: Partial<PublicContribution>): PublicContribution => PublicContributionSchema.parse({ position_ref: "added:w", contributor: null,
    contributed_on: "2026-12-02", line: "A line.", summary: "A summary.", fate: "PARTLY_HELD", what_changed: [], own_rewrite: true, on_ref: null, ...over });
  const page = { story_short: { change: { text: CARD } }, answer: { residual_objections: ["Sanctions may not hold.", ""], reversal_point: "none" } } as unknown as PublicDebate;
  it("a page whose digs carry no result reads as before", () => {
    expect(publicDigResultsOf(page, [contribution({ added_path: true })])).toEqual({});
  });
  it("the card a dig took is dug with its word; its narrower point stands under the new path; the cards nobody dug stay open", () => {
    const results = publicDigResultsOf(page, [contribution({ added_path: true, result: "NARROWED", still_open: OPEN })]);
    expect(results.dug_cards).toEqual([{ place: "w", position_ref: "added:w", result: "NARROWED" }]);
    expect(results.open_now).toEqual([{ kind: "STILL_OPEN", text: OPEN.text, would_settle: OPEN.would_settle, under: "added:w" },
      { kind: "CARD", place: "o:0", text: "Sanctions may not hold." }]);
    // A later dig of the same path that left nothing open closes the point.
    const later = publicDigResultsOf(page, [contribution({ added_path: true, result: "NARROWED", still_open: OPEN }),
      contribution({ result: "SETTLED", settled: "It holds." })]);
    expect(later.open_now).toEqual([{ kind: "CARD", place: "o:0", text: "Sanctions may not hold." }]);
  });
  it("the owner's map carries the added path's result and what is open now", () => {
    const debate = { public_ref: "11111111-2222-4333-8444-555555555555", contributions: [contribution({ added_path: true, result: "SETTLED", settled: "It holds." })],
      open_now: openNowOf({ stillOpen: [], cards: [{ place: "w", text: CARD }], dugPlaces: new Set(["w"]) }) } as unknown as PublicDebate;
    const changes = OwnerPublicChangesSchema.parse(ownerPublicChangesOf(debate));
    expect(changes.added_paths[0]).toMatchObject({ position_ref: "added:w", result: "SETTLED", settled: "It holds." });
    expect(changes.open_now).toEqual([]);
  });
  it("a person's own debate: a dig on a path and a dig on a card, each read from what its answer serves", () => {
    const rewrite = PathRewriteSchema.parse({ rewrite_id: "r1", dig_run_id: ROOT, dig_level: 1, dig_finished_at: "2026-12-02T10:00:00.000Z", state: "READY",
      rewritten_at: "2026-12-02T10:05:00.000Z", changed: true, text: { line: "L", summary: "S", fate: "HELD_UP" }, what_changed: ["W"], fate_before: "PARTLY_HELD",
      view: null, dig_paths: [], result: "NARROWED", still_open: OPEN });
    const version = MainAnswerVersionSchema.parse({ version: 1, updated_at: "2026-12-02T11:00:00.000Z", trigger: "PATH_ADDED", position_ref: "b1@run",
      segments: [{ text: "A." }], moved: "It moved.", dig_result: { place: "o:0", result: "SETTLED", settled: "It holds." } });
    const read = debateOpenNowOf({ pathRewrites: { paths: [{ position_ref: "b2", current: rewrite.state === "READY" ? rewrite.text : null, history: [rewrite] }],
      changed_since: { count: 1, since_report_version: null } }, mainAnswer: { current: version, history: [version] }, change: CARD,
    objections: ["Sanctions may not hold."] });
    expect(read.dug_cards).toEqual([{ place: "o:0", result: "SETTLED" }]);
    expect(read.open_now).toEqual([{ kind: "STILL_OPEN", text: OPEN.text, would_settle: OPEN.would_settle, under: "b2" }, { kind: "CARD", place: "w", text: CARD }]);
    expect(debateOpenNowOf({ pathRewrites: undefined, mainAnswer: undefined, change: CARD, objections: [] })).toEqual({});
  });
});
