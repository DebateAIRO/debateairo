// WHAT A DIG GIVES BACK: the result word's one rule, the near-copy rule and the sentence count, the best-effort parts of the v4 path writer
// and of the main-answer update, the material that tells the writer what the dig was for, the update's own check, the report's dossier and
// story check, the replay rule across an upload, the contribution check's material and the reads' "what would change the answer now".
// Pure: no database, no vendor.
import { describe, expect, it } from "vitest";
import {
  DIG_PLACE_PATTERN, DIG_RESULTS, DIG_RESULT_LIMITS, MainAnswerVersionSchema, OpenNowItemSchema, OwnerPublicChangesSchema, PathRewriteSchema, PublicContributionSchema,
  digResultOf, openNowOf, openPointPathOf, openPointPlaceOf, type PublicContribution, type PublicDebate
} from "@debateai/contract";
import { digAnchorOf, digPicksOnOnePath } from "../../apps/api/src/dig-admission.js";
import { publicContributionCheckFields } from "@debateai/judgement";
import {
  ANSWER_UPDATE_CHECK_CRITERION, ANSWER_UPDATE_CHECK_V1_PROMPT_CONTRACT, ANSWER_UPDATE_MOVED_LINES, DIG_RESULT_FIRMNESS_SENTENCE, DUG_POINT_REPEAT_MIN_WORDS,
  PATH_REWRITE_CHECKER_V3_INSTRUCTION, PATH_REWRITE_CHECKER_V4_INSTRUCTION, PATH_REWRITE_CHECKER_V4_LINE, PATH_REWRITE_REPLY_ISSUES,
  PATH_REWRITE_V4_PURPOSE_PARAGRAPH, PATH_REWRITE_V4_RESULT_PARAGRAPH, PATH_REWRITE_WRITER_V3_INSTRUCTION, PATH_REWRITE_WRITER_V4_INSTRUCTION,
  PATH_REWRITE_WRITER_V4_PROMPT_CONTRACT, PathRewriteReplySchema, PathRewriteReplyV4Schema, REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT, REPORT_REPLY_ISSUES,
  REPORT_STORY_CHECKER_V2_INSTRUCTION, REPORT_STORY_CHECKER_V3_CRITERION, REPORT_STORY_CHECKER_V3_INSTRUCTION, REPORT_STORY_V3_DIGS_PARAGRAPH,
  REPORT_STORY_V2_SHORT_ANSWER, REPORT_STORY_V3_PROMPT_CONTRACT, REPORT_STORY_V4_PROMPT_CONTRACT, REPORT_STORY_V4_SHORT_ANSWER,
  REPORT_STORY_WRITER_V2_INSTRUCTION, REPORT_STORY_WRITER_V3_INSTRUCTION, REPORT_STORY_WRITER_V4_INSTRUCTION, SHORT_ANSWER_REPEAT_MIN_WORDS, answerUpdateDraftOf, answerUpdateV1Contract,
  classifyAnswerUpdateContent, classifyPathRewriteContent, parsePathRewriteDraft, pathRewriteReplyIssues, reportAnswerV6Contract, reportStoryIssues,
  restatesTheDugPoint, sentencesOf, servedAnswerUpdate, servedPathRewriteBody, type PathRewriteDraft, type PathRewriteIndex
} from "@debateai/story";
import { debateOpenNowOf } from "../../packages/serve/src/path-rewrites.js";
import { publicDigResultsOf, ownerPublicChangesOf } from "../../apps/api/src/public-tree.js";
import { buildInvestigationDossier, dossierFieldsOf, thisDigReserveBytes, withThisDig } from "../../apps/runner/src/investigation-dossier.js";
import { newPathReallyChanged, resultOfRewrite } from "../../apps/runner/src/path-change.js";
import { buildPathRewriteMaterial, dugPointOf } from "../../apps/runner/src/path-rewrite-material.js";
import { basisOf, contentOf, sourcedPointIdsOf } from "../../apps/runner/src/path-rewrite.js";
import { checkedSitesOf, createReplayBook, type RecordedCall } from "../../apps/runner/src/run-replay.js";
import { ROOT, investigationInput, readyDig } from "../support/investigation-close-world.js";
import { AI_PICK, dig, storyParentPath } from "../support/path-rewrite-world.js";

const OPEN = Object.freeze({ text: "Whether the security services would stay united in a regime crisis.",
  would_settle: "Accounts of how the services behaved in earlier crises." });
const CARD = "The conclusion would change a lot depending on the kind of defeat.";

/* ----------------------------------------------------------------- the rule */

describe("the result word: one rule, decided by code", () => {
  it("has three words", () => {
    expect(DIG_RESULTS).toEqual(["SETTLED", "NARROWED", "UNMOVED"]);
  });
  // Every row of the rule, in its order: the first that holds gives the word.
  const ROWS = [
    { row: "1. a narrower point open", input: { settled: "It holds.", stillOpen: OPEN, reallyChanged: true, newPathDecided: true }, word: "NARROWED" },
    { row: "1. a narrower point open, nothing else", input: { settled: null, stillOpen: OPEN, reallyChanged: false }, word: "NARROWED" },
    { row: "2. settled, path really changed", input: { settled: "It holds.", stillOpen: null, reallyChanged: true }, word: "SETTLED" },
    { row: "2. settled wins over 'did not really change'", input: { settled: "It holds.", stillOpen: null, reallyChanged: false }, word: "SETTLED" },
    { row: "3. a new path whose fate decides it", input: { settled: null, stillOpen: null, reallyChanged: true, newPathDecided: true }, word: "SETTLED" },
    { row: "4. nothing settled or open, the path really changed", input: { settled: "", stillOpen: null, reallyChanged: true }, word: "NARROWED" },
    { row: "5. nothing at all", input: { settled: "  ", stillOpen: null, reallyChanged: false }, word: "UNMOVED" }
  ] as const;
  it.each(ROWS)("$row → $word", ({ input, word }) => {
    expect(digResultOf(input)).toBe(word);
  });

  const cardBefore = { line: CARD, summary: null, fate: "SET_ASIDE" as const, newPath: true as const };
  it("a path made from a card that only says the card again reads UNMOVED (the real dig that prompted this)", () => {
    const again = { line: "The conclusion would change a lot depending on the kind of defeat.", summary: "It depends on the kind of defeat.", fate: "PARTLY_HELD" as const };
    expect(newPathReallyChanged(CARD, again)).toBe(false);
    expect(resultOfRewrite(cardBefore, { ...again, settled: "", still_open: null })).toBe("UNMOVED");
  });
  it("an objection found not to hold (FELL) or to hold (HELD_UP) reads SETTLED, never 'Nothing moved'", () => {
    const objection = { line: "Sanctions may not hold.", summary: null, fate: "SET_ASIDE" as const, newPath: true as const };
    expect(resultOfRewrite(objection, { line: "Sanctions may not hold.", summary: "Sanctions may not hold.", fate: "FELL", settled: "", still_open: null })).toBe("SETTLED");
    expect(resultOfRewrite(objection, { line: "x", summary: "y", fate: "HELD_UP" })).toBe("SETTLED");
  });
  it("a new path that says something new but decides nothing reads NARROWED", () => {
    expect(resultOfRewrite(cardBefore, { line: "An orderly retreat is the likeliest of three kinds of defeat.", summary: "Collapse is least likely.",
      fate: "PARTLY_HELD" })).toBe("NARROWED");
  });
  it("an existing path: code's own measure of its words", () => {
    const path = { line: "Yes: a second pier would cut the queues.", summary: null, fate: "HELD_UP" as const };
    expect(resultOfRewrite(path, { line: "Yes: a second pier would cut the queues.", summary: "s", fate: "HELD_UP" })).toBe("UNMOVED");
    expect(resultOfRewrite(path, { line: "No: winter ridership halves.", summary: "s", fate: "FELL" })).toBe("NARROWED");
  });
});

/* ----------------------------------------------------------------- the near-copy rule and the sentence count */

describe("the near-copy rule: only a near-copy of the dug point is refused", () => {
  const POINT = "The conclusion would change a lot depending on the kind of defeat Russia suffers.";
  const ROWS = [
    { case: "the same words", text: POINT, refused: true },
    { case: "the same words, other case and punctuation", text: "the conclusion WOULD change a lot, depending on the kind of defeat russia suffers", refused: true },
    { case: "a light paraphrase of the same length", text: "The conclusion would change greatly depending on the type of defeat Russia suffers.", refused: true },
    { case: "the whole point quoted, made narrower (the reviewer's example)", text: `Whether ${POINT} holds for the army and the security services`, refused: false },
    { case: "a narrower point sharing a few words", text: "Whether the security services would stay united in a regime crisis.", refused: false },
    { case: "a short answer", text: "It depends.", refused: false }
  ] as const;
  it.each(ROWS)("$case → refused: $refused", ({ text, refused }) => {
    expect(restatesTheDugPoint(text, POINT)).toBe(refused);
  });
  it("counts words as the short answer's repeat check does", () => {
    expect(DUG_POINT_REPEAT_MIN_WORDS).toBe(SHORT_ANSWER_REPEAT_MIN_WORDS);
  });
  it("counts sentences by the language's own breaks: an abbreviation is no end", () => {
    expect(sentencesOf("Under art. 5 the court ruled. It held.", "en")).toHaveLength(2);
    expect(sentencesOf("U.S. troops left in 2021.", "en")).toHaveLength(1);
    expect(sentencesOf("Potrivit art. 5 din lege, nu. Altceva.", "ro")).toHaveLength(2);
    expect(sentencesOf("冬季减半。夏季不变。", "zh")).toHaveLength(2);
    expect(sentencesOf("", "en")).toEqual([]);
  });
});

/* ----------------------------------------------------------------- the words */

describe("the new words", () => {
  it("v4: v3's paragraphs with the purpose paragraph second and the result paragraph after what became of the path", () => {
    const v3 = PATH_REWRITE_WRITER_V3_INSTRUCTION.split("\n\n");
    const v4 = PATH_REWRITE_WRITER_V4_INSTRUCTION.split("\n\n");
    expect(v4).toHaveLength(v3.length + 2);
    expect(v4[1]).toBe(PATH_REWRITE_V4_PURPOSE_PARAGRAPH);
    const fateAt = v3.findIndex((paragraph) => paragraph.startsWith("Say what became of the path:"));
    expect(v4[fateAt + 2]).toBe(PATH_REWRITE_V4_RESULT_PARAGRAPH);
    expect(PATH_REWRITE_V4_RESULT_PARAGRAPH).toContain(DIG_RESULT_FIRMNESS_SENTENCE);
    expect(v4.filter((paragraph) => paragraph !== PATH_REWRITE_V4_PURPOSE_PARAGRAPH && paragraph !== PATH_REWRITE_V4_RESULT_PARAGRAPH)).toEqual(v3);
    expect(PATH_REWRITE_CHECKER_V4_INSTRUCTION.replace(`${PATH_REWRITE_CHECKER_V4_LINE}\n`, "")).toBe(PATH_REWRITE_CHECKER_V3_INSTRUCTION);
    expect(PATH_REWRITE_WRITER_V4_PROMPT_CONTRACT.answerForm).toContain("never SET_ASIDE");
  });
  it("the update's writers are the v6 writers' words and its lines; its check is v5's words and one criterion; story v3 one paragraph more", () => {
    for (const followUps of [false, true]) {
      for (const later of [false, true]) {
        expect(answerUpdateV1Contract({ followUps, later }).instruction).toBe(`${reportAnswerV6Contract({ followUps, later }).instruction}\n\n${ANSWER_UPDATE_MOVED_LINES}`);
      }
    }
    expect(ANSWER_UPDATE_MOVED_LINES).toContain(DIG_RESULT_FIRMNESS_SENTENCE);
    expect(ANSWER_UPDATE_CHECK_V1_PROMPT_CONTRACT.instruction).toBe(`${REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT.instruction}\n\n${ANSWER_UPDATE_CHECK_CRITERION}`);
    expect(ANSWER_UPDATE_CHECK_V1_PROMPT_CONTRACT.answerForm).toContain('"segments" | "moved" | "settled" | "still_open"');
    const v2 = REPORT_STORY_WRITER_V2_INSTRUCTION.split("\n\n");
    expect(REPORT_STORY_WRITER_V3_INSTRUCTION.split("\n\n")).toEqual([...v2.slice(0, 2), REPORT_STORY_V3_DIGS_PARAGRAPH, ...v2.slice(2)]);
    expect(REPORT_STORY_CHECKER_V3_INSTRUCTION.replace(REPORT_STORY_CHECKER_V3_CRITERION, "")).toBe(REPORT_STORY_CHECKER_V2_INSTRUCTION);
  });
  it("the report's story v4 is v3 word for word but for its short answer: the conclusion only, the reasons left to the answer below it", () => {
    expect(REPORT_STORY_V4_SHORT_ANSWER).toBe("the short answer, one or two sentences in your own words that give only the conclusion and how firm "
      + "it is, and leave the reasons to the answer, which the person reads right below it; ");
    expect(REPORT_STORY_WRITER_V3_INSTRUCTION.split(REPORT_STORY_V2_SHORT_ANSWER)).toHaveLength(2);
    expect(REPORT_STORY_WRITER_V4_INSTRUCTION).toBe(REPORT_STORY_WRITER_V3_INSTRUCTION.replace(REPORT_STORY_V2_SHORT_ANSWER, REPORT_STORY_V4_SHORT_ANSWER));
    expect(REPORT_STORY_WRITER_V4_INSTRUCTION).not.toContain("at most three sentences");
    expect(REPORT_STORY_V4_PROMPT_CONTRACT.contractId).toBe("report.story.v4");
    expect(REPORT_STORY_V4_PROMPT_CONTRACT.answerForm).toBe(REPORT_STORY_V3_PROMPT_CONTRACT.answerForm);
  });
});

/* ----------------------------------------------------------------- the v4 parts: best-effort */

const INDEX: PathRewriteIndex = Object.freeze({ pointRefs: new Set(["P1", "P2"]), digPathRefs: ["D1"], personWords: false, version: "v4" as const,
  dugText: CARD, newPath: true, languageCode: "en" });
const BASE = Object.freeze({ line: "Three kinds of defeat lead to different futures.", summary: "An orderly retreat is the likeliest of the three.",
  what_changed: [{ text: "The dig weighed the three kinds against each other.", rests_on: ["P1"] }], fate: "PARTLY_HELD" as const, view: null,
  dig_paths: [{ position_ref: "D1", line: "An orderly retreat is likeliest.", fate: "HELD_UP" as const }] });
const reply = (over: Partial<PathRewriteDraft> = {}): PathRewriteDraft => Object.freeze({ ...BASE, settled: "", still_open: null, ...over });
const kept = (over: Record<string, unknown>, index: PathRewriteIndex = INDEX) => {
  const content = JSON.stringify({ ...BASE, ...over });
  expect(classifyPathRewriteContent(content, index).parseStatus).toBe("PARSED");
  return parsePathRewriteDraft(content, index);
};

describe("the v4 parts are best-effort: what breaks a rule is left out, never asked again, never a failed rewrite", () => {
  it("keeps parts that pass", () => {
    expect(kept({ settled: "A collapse of authority is the least likely of the three.", still_open: OPEN })).toMatchObject({
      settled: "A collapse of authority is the least likely of the three.", still_open: OPEN });
  });
  it("leaves out more than two sentences settled, a near-copy of the dug point, a ref, and keeps the rest", () => {
    expect(kept({ settled: "One holds. Two holds. Three holds.", still_open: OPEN })).toMatchObject({ settled: "", still_open: OPEN });
    expect(kept({ settled: "It holds under art. 5 of the treaty. Nothing else.", still_open: OPEN })).toMatchObject({ settled: "It holds under art. 5 of the treaty. Nothing else." });
    expect(kept({ still_open: { text: CARD, would_settle: "More data." } })).toMatchObject({ still_open: null });
    expect(kept({ settled: "P1 settles it.", still_open: OPEN })).toMatchObject({ settled: "", still_open: OPEN });
    expect(kept({ still_open: { text: "Whether D1 holds in winter.", would_settle: "Counts." } })).toMatchObject({ still_open: null });
  });
  it("reads a reply without the parts, or with ill-formed ones, as one that settled nothing", () => {
    expect(kept({})).toMatchObject({ settled: "", still_open: null });
    expect(kept({ settled: "x".repeat(DIG_RESULT_LIMITS.settledMaxChars + 1), still_open: { text: "", would_settle: "y" } })).toMatchObject({ settled: "", still_open: null });
  });
  it("drops the parts when they alone break the language", () => {
    const language = (value: unknown) => (JSON.stringify(value).includes("Ceva") ? [{ message: "LANGUAGE" }] : []);
    const content = JSON.stringify({ ...BASE, settled: "Ceva s-a lămurit.", still_open: OPEN });
    expect(classifyPathRewriteContent(content, INDEX, undefined, language).parseStatus).toBe("PARSED");
    expect(parsePathRewriteDraft(content, INDEX, undefined, language)).toMatchObject({ settled: "", still_open: null });
  });
  it("its one hard rule stays: a new path is never 'set aside'; an existing one may be", () => {
    expect(pathRewriteReplyIssues(reply({ fate: "SET_ASIDE" }), INDEX).map((issue) => issue.message)).toEqual([PATH_REWRITE_REPLY_ISSUES.newPathSetAside]);
    expect(pathRewriteReplyIssues(reply({ fate: "SET_ASIDE" }), { ...INDEX, newPath: false })).toEqual([]);
  });
  it("a part the checker's reservation names was passed by no checker: it is left out", () => {
    const outcome = (reservation: string | null) => ({ outcome: "READY_WITH_RESERVATION" as const, body: reply({ settled: "It holds.", still_open: OPEN }),
      reservation, servedRound: 2, laterFailure: null, rounds: [] });
    expect(servedPathRewriteBody(outcome(JSON.stringify({ part: "settled", problem: "x" })))).toMatchObject({ settled: "", still_open: OPEN });
    expect(servedPathRewriteBody(outcome(JSON.stringify({ part: "still_open", problem: "x" })))).toMatchObject({ settled: "It holds.", still_open: null });
    expect(servedPathRewriteBody(outcome(JSON.stringify({ part: "line", problem: "x" })))).toMatchObject({ settled: "It holds.", still_open: OPEN });
  });
  it("v3's form refuses the parts", () => {
    expect(PathRewriteReplySchema.safeParse(reply({ settled: "x" })).success).toBe(false);
    expect(PathRewriteReplyV4Schema.safeParse(BASE).success).toBe(true);
  });
});

describe("the main-answer update's parts are best-effort too", () => {
  const index = Object.freeze({ refs: new Set(["A1"]), cardRefs: ["G1"], update: { addsPath: true, dugText: CARD }, languageCode: "en" });
  const segments = [{ text: "Build it for rush hour.", rests_on: ["A1"] }];
  it("keeps one sentence moved and, for a dig that added a path, what it settled and left open", () => {
    expect(answerUpdateDraftOf({ segments, moved: "The answer now limits the pier to rush hour.", settled: "It holds.", still_open: OPEN }, index))
      .toEqual({ segments, moved: "The answer now limits the pier to rush hour.", settled: "It holds.", still_open: OPEN });
  });
  it("leaves out two sentences moved, a ref, a near-copy of the card, and never refuses the answer over them", () => {
    expect(answerUpdateDraftOf({ segments, moved: "One moved. Two moved.", settled: "G1 settled it.", still_open: { text: CARD, would_settle: "x" } }, index))
      .toEqual({ segments, moved: "", settled: "", still_open: null });
    const content = JSON.stringify({ segments, moved: "One moved. Two moved.", settled: "x", still_open: null });
    expect(classifyAnswerUpdateContent(content, index).parseStatus).toBe("PARSED");
    expect(classifyAnswerUpdateContent(JSON.stringify({ segments }), index).parseStatus).toBe("PARSED");
    expect(answerUpdateDraftOf({ segments, moved: "Under art. 5 the answer now holds.", settled: "", still_open: null }, index).moved).toBe("Under art. 5 the answer now holds.");
  });
  it("for a dig that added no path, settled and still open are none", () => {
    const other = { ...index, update: { addsPath: false, dugText: null } };
    expect(answerUpdateDraftOf({ segments, moved: "It moved.", settled: "Something.", still_open: OPEN }, other)).toMatchObject({ settled: "", still_open: null });
  });
  it("a part the check's reservation names is left out", () => {
    const body = { segments, moved: "It moved.", settled: "It holds.", still_open: OPEN };
    expect(servedAnswerUpdate(body, JSON.stringify({ part: "moved", problem: "x" }))).toMatchObject({ moved: "", settled: "It holds." });
    expect(servedAnswerUpdate(body, null)).toEqual(body);
  });
  it("the update's material names the dig before the length line and before the check's candidate; its room is counted before the fit", () => {
    const built = buildInvestigationDossier(investigationInput());
    if (built.kind !== "BUILT") throw new Error("not built");
    const thisDig = { ref: "G2", addsPath: true, dug: { kind: "what would change the answer", text: CARD } };
    const wrapped = withThisDig(built.material, thisDig);
    const names = wrapped.answerWriter.map((entry) => entry.name);
    expect(names.indexOf("this_dig")).toBe(names.indexOf("answer_length") - 1);
    const checker = wrapped.answerCheckerOf({ segments }).map((entry) => entry.name);
    expect(checker.indexOf("this_dig")).toBe(checker.indexOf("candidate_answer") - 1);
    expect(wrapped.answerWriter.slice(0, dossierFieldsOf(built).length)).toEqual(dossierFieldsOf(built));
    expect(thisDigReserveBytes(thisDig)).toBeGreaterThan(Buffer.byteLength(wrapped.answerWriter.find((entry) => entry.name === "this_dig")!.content));
    // A dossier whose room is reserved lands on the same or a lower ladder place.
    const reserved = buildInvestigationDossier(investigationInput(), { reserveBytes: 150_000 });
    expect(reserved.kind === "TOO_LARGE" || reserved.ladderAt >= built.ladderAt).toBe(true);
  });
});

/* ----------------------------------------------------------------- the material, the basis, the sealed text */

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
    expect(built.material.index).toMatchObject({ version: "v4", newPath: true, dugText: CARD });
  });
  it("v3 (a climb's) is the material as before", () => {
    const built = buildPathRewriteMaterial({ question, parent: storyParentPath({ newPath: true }), picks: [AI_PICK], digPaths: [], dug: { kind: "POINT", text: AI_PICK.text } });
    if (built.kind !== "BUILT") throw new Error("not built");
    const fields = new Map(built.material.writer.map((entry) => [entry.name, entry.content]));
    expect(fields.has("dug")).toBe(false);
    expect(JSON.parse(fields.get("path")!)).toMatchObject({ fate: "HELD_UP" });
  });
  it("the basis: SOURCES when a point the result rests on cites a checked source, else REASONING; sealed beside the word", () => {
    const parent = storyParentPath();
    const sourced = sourcedPointIdsOf(parent, []);
    const pointIds = new Map([["P1", parent.points[0]!.id], ["P2", parent.points[1]!.id]]);
    expect(basisOf(reply(), pointIds, sourced)).toBe("SOURCES");
    expect(basisOf(reply({ what_changed: [{ text: "x", rests_on: ["P2"] }] }), pointIds, sourced)).toBe("REASONING");
    const content = contentOf(reply({ settled: "Collapse is least likely.", still_open: OPEN }), pointIds, new Map([["D1", "b1@x"]]), { result: "NARROWED", basis: "REASONING" });
    expect(content).toMatchObject({ result: "NARROWED", basis: "REASONING", settled: "Collapse is least likely.", still_open: OPEN });
    expect(contentOf(reply(), pointIds, new Map(), { result: "UNMOVED", basis: "SOURCES" })).not.toHaveProperty("settled");
  });
});

/* ----------------------------------------------------------------- the report */

describe("the report's dossier and story", () => {
  const CARD_DIG = "99999999-0000-4000-8000-000000000001";
  const answer = { headline: "Yes, for rush hour.", summary: "A second pier relieves the morning crush.", change: "Falling ridership would change it.",
    objections: ["Winter storms close the harbour.", "Upkeep doubles after ten years."] };
  const cardDig = readyDig({ runId: CARD_DIG, positionRef: null, finishedAt: "2026-10-31T13:00:00.000Z", rewrite: null,
    picks: Object.freeze([Object.freeze({ text: "Winter storms close the harbour.", by: "AI_SUGGESTION" as const })]),
    card: Object.freeze({ place: "o:0", text: "Winter storms close the harbour." }),
    result: Object.freeze({ result: "NARROWED" as const, settled: "Storms close it a few days a year.", stillOpen: OPEN, basis: "REASONING" as const }) });
  const built = (digs = [...investigationInput().digs, cardDig]) => {
    const dossier = buildInvestigationDossier(investigationInput({ first: { ...investigationInput().first, answer }, digs }));
    if (dossier.kind !== "BUILT") throw new Error("not built");
    return dossier;
  };
  it("open_now lists the narrower point, then the objections and what would change the answer that no dig took", () => {
    const fields = new Map(dossierFieldsOf(built()).map((entry) => [entry.name, entry.content]));
    const card = (JSON.parse(fields.get("follow_ups")!) as Array<{ ref: string; dug_card?: unknown; basis?: string }>).find((entry) => entry.dug_card !== undefined)!;
    expect(card.basis).toBe("REASONING");
    expect(JSON.parse(fields.get("open_now")!)).toEqual([{ point: OPEN.text, would_settle: OPEN.would_settle, left_by: card.ref },
      { point: "Upkeep doubles after ten years.", card: "an objection still standing against the answer" },
      { point: "Falling ridership would change it.", card: "what would change the answer" }]);
  });
  // Stage 2, Task 31e.
  it("the report is told what each kind of card was: an open point of the answer by the owner's words, the others as before", () => {
    for (const [place, words] of [["op:0123456789abcdef0123456789abcdef", "a point the answer left open"], ["eg:first:1", "a point the answer left open"], ["w", "what would change the answer"],
      ["o:0", "an objection still standing against the answer"], ["more-kp07", "a path left out before the debate started"]] as const) {
      const text = "Butter: 180 g / Butter: 200 g";
      const fields = new Map(dossierFieldsOf(built([{ ...cardDig, card: { place, text } }])).map((entry) => [entry.name, entry.content]));
      expect((JSON.parse(fields.get("follow_ups")!) as readonly { dug_card?: unknown }[]).flatMap((entry) => entry.dug_card ?? [])).toEqual([{ kind: words, text }]);
    }
  });
  // Stage 2, Task 36.
  it("a narrower point a dig left open, dug from the answer's own list, is open no more; the same words on another card are another thing", () => {
    const openPoints = (place: string, settled: string | null = "It is known now.") => {
      const again = { ...cardDig, runId: "99999999-0000-4000-8000-000000000002", finishedAt: "2026-10-31T14:00:00.000Z", picks: [], card: { place, text: OPEN.text }, result: { result: "SETTLED" as const, settled, stillOpen: null } };
      const fields = new Map(dossierFieldsOf(built([cardDig, again])).map((entry) => [entry.name, entry.content]));
      return (JSON.parse(fields.get("open_now")!) as readonly { point: string }[]).map((entry) => entry.point);
    };
    expect(openPoints("eg:first:1")).not.toContain(OPEN.text);
    expect(openPoints("w")).toContain(OPEN.text);
    // One that settled nothing closes nothing: whoever writes later is still told that the point is open.
    for (const nothing of [null, " "]) expect(openPoints("eg:first:1", nothing)).toContain(OPEN.text);
  });
  it("the story's 'what would change it' may not be a near-copy of a card a dig took", () => {
    const index = built().material.index;
    expect(index.dugCards).toEqual(["Winter storms close the harbour."]);
    const story = { short_answer: "Yes, for rush hour.", what_would_change: "Winter storms close the harbour.", how_it_went: [], still_open: [] };
    expect(reportStoryIssues(story, index).map((issue) => issue.message)).toEqual([REPORT_REPLY_ISSUES.wouldChangeIsDug]);
    expect(reportStoryIssues({ ...story, what_would_change: OPEN.text }, index)).toEqual([]);
  });
});

/* ----------------------------------------------------------------- across an upload */

describe("a checker's answer recorded before its writer was asked again never stands for the new draft", () => {
  const OLD = "a".repeat(64);
  const NEW = "b".repeat(64);
  const recorded = (callSiteKey: string, actorRef: string, raw: string): RecordedCall => ({ callSiteKey, actorRef, attempts: [{
    callSiteKey, actorRef, outcome: "OK", ledgerEntryRef: `ledger:${callSiteKey}`, rawArtifactRef: `raw:${callSiteKey}`, thinkingLevel: null, contractHash: OLD,
    promptFingerprint: `fp:${callSiteKey}`, artifact: { rawText: raw, provider: "openai-compatible-http", modelId: "m", maker: "x", modelVersion: null, thinkingTokens: null, attempt: 1 } }] });
  const book = () => createReplayBook({ calls: [recorded("PATH_REWRITE:WRITER:1", "ref-w", "{}"), recorded("PATH_REWRITE:CHECKER:1", "ref-c", "{}")], earlierNodes: [] });
  it("names the writer sites a checker judges", () => {
    expect(checkedSitesOf("PATH_REWRITE:CHECKER:2:BACKUP")).toEqual(["PATH_REWRITE:WRITER:2"]);
    expect(checkedSitesOf("ANSWER_UPDATE:ANSWER_CHECK:1")).toEqual(["ANSWER_UPDATE:ANSWER:1", "ANSWER_UPDATE:ANSWER_ASKED:1"]);
    expect(checkedSitesOf("INVESTIGATION_REPORT:STORY_CHECK:1")).toEqual(["INVESTIGATION_REPORT:STORY:1"]);
    // A path's own answer, whose name ends in the path and the round (Task 23b): the check follows its own path's writer of that round.
    for (const suffix of ["", ":BACKUP"]) expect(checkedSitesOf(`PATH_OUTCOME:CHECKER:3:2${suffix}`)).toEqual(["PATH_OUTCOME:WRITER:3:2"]);
    expect(checkedSitesOf("PATH_OUTCOME:WRITER:3:2")).toEqual([]);
    expect(checkedSitesOf("JUDGE:review:x")).toEqual([]);
  });
  it("the writer stood: its checker's verdict stands with it", () => {
    const one = book();
    expect(one.take({ callSiteKey: "PATH_REWRITE:WRITER:1", providerRef: "ref-w", fingerprint: "new-writer", contractHash: NEW })?.stood).toBe(true);
    expect(one.take({ callSiteKey: "PATH_REWRITE:CHECKER:1", providerRef: "ref-c", fingerprint: "new-checker", contractHash: NEW })?.stood).toBe(true);
  });
  it("the writer was asked anew: the old verdict does not stand, and the check is asked", () => {
    const one = book();
    one.askedAnew?.("PATH_REWRITE:WRITER:1");
    expect(one.take({ callSiteKey: "PATH_REWRITE:CHECKER:1", providerRef: "ref-c", fingerprint: "new-checker", contractHash: NEW })).toBeNull();
    // A replay of the very same bytes is no standing answer, and is replayed as always.
    expect(one.take({ callSiteKey: "PATH_REWRITE:CHECKER:1", providerRef: "ref-c", fingerprint: "fp:PATH_REWRITE:CHECKER:1", contractHash: OLD })).not.toBeNull();
  });
});

/* ----------------------------------------------------------------- the contribution check reads what goes public */

describe("the contribution check reads what the dig gave back", () => {
  const input = { question: "Q?", pathBefore: "P", personWrote: [], line: "L", summary: "S", whatChanged: ["W"], digPaths: [] };
  it("with the rewrite, and the bytes of a rewrite without it as before", () => {
    const plain = publicContributionCheckFields(input);
    expect(plain.find((field) => field.name === "rewritten_path")!.content).toBe(JSON.stringify({ line: "L", summary: "S", what_changed: ["W"] }));
    const withResult = publicContributionCheckFields({ ...input, settled: "It holds.", stillOpen: OPEN });
    expect(JSON.parse(withResult.find((field) => field.name === "rewritten_path")!.content)).toEqual({ line: "L", summary: "S", what_changed: ["W"],
      settled: "It holds.", still_open: OPEN });
  });
});

/* ----------------------------------------------------------------- the reads */

describe("a narrower point a dig left open is a place of its own", () => {
  it("open:<path> names the newest still-open point of that path, and reads back to the path; anything else names none", () => {
    expect(openPointPlaceOf("b2")).toBe("open:b2");
    expect(openPointPlaceOf("added:w")).toBe("open:added:w");
    expect(openPointPathOf("open:added:o:3")).toBe("added:o:3");
    expect(openPointPathOf("path:b2")).toBeNull();
    expect(openPointPathOf("open:")).toBeNull();
    expect(openPointPlaceOf("has space")).toBeNull();
    expect(openPointPlaceOf("x".repeat(151))).toBeNull();
    // Every place it writes is a place a dig may name.
    expect(DIG_PLACE_PATTERN.test(openPointPlaceOf("b".repeat(150))!)).toBe(true);
  });
  it("each still-open item of what is open now carries the place a dig of it sends", () => {
    const items = openNowOf({ stillOpen: [{ under: "b1", still_open: { text: "Whether it lasts.", would_settle: "Two more winters of counts." } }],
      cards: [{ place: "w", text: "What would change it." }], dugPlaces: new Set() });
    expect(items).toEqual([{ kind: "STILL_OPEN", text: "Whether it lasts.", would_settle: "Two more winters of counts.", under: "b1", place: "open:b1" },
      { kind: "CARD", place: "w", text: "What would change it." }]);
    // An item a read wrote before the place was kept still reads.
    expect(OpenNowItemSchema.safeParse({ kind: "STILL_OPEN", text: "Whether it lasts.", would_settle: "Counts.", under: "b1" }).success).toBe(true);
    // Its place is a still-open point's place and nothing else.
    for (const place of ["path:b1", "w", "open:", "open:has space", "anything"]) {
      expect(OpenNowItemSchema.safeParse({ kind: "STILL_OPEN", text: "Whether it lasts.", would_settle: "Counts.", under: "b1", place }).success, place).toBe(false);
    }
  });
  it("the dig admission reads open:<path> as that path: the dig lands on it, as a dig of the whole path does", () => {
    const parent = { parent_run_id: "77777777-7777-4777-8777-777777777777", places: ["open:b2"], mode: "quick" as const };
    const index = [{ pathId: "b1", nodeRefs: ["n1"] }, { pathId: "b2", nodeRefs: ["n2"] }];
    expect(digAnchorOf(parent, index)).toBe("b2");
    expect(digAnchorOf({ ...parent, places: ["open:b2", "p:n2"] }, index)).toBe("b2");
    expect(digPicksOnOnePath({ ...parent, places: ["open:b2", "p:n1"] }, index)).toBe(false);
  });
});

describe("what would change the answer now, in the reads", () => {
  const contribution = (over: Partial<PublicContribution>): PublicContribution => PublicContributionSchema.parse({ position_ref: "added:w", contributor: null,
    contributed_on: "2026-12-02", line: "A line.", summary: "A summary.", fate: "PARTLY_HELD", what_changed: [], own_rewrite: true, on_ref: null, ...over });
  const page = { story_short: { change: { text: CARD } }, answer: { residual_objections: ["Sanctions may not hold.", ""], reversal_point: "none" } } as unknown as PublicDebate;
  it("a page whose digs carry no result reads as before", () => {
    expect(publicDigResultsOf(page, [contribution({ added_path: true })])).toEqual({});
  });
  it("the card a dig took is dug with its word; its narrower point stands under the new path; the cards nobody dug stay open", () => {
    const results = publicDigResultsOf(page, [contribution({ added_path: true, result: "NARROWED", basis: "REASONING", still_open: OPEN })]);
    expect(results.dug_cards).toEqual([{ place: "w", position_ref: "added:w", result: "NARROWED" }]);
    expect(results.open_now).toEqual([{ kind: "STILL_OPEN", text: OPEN.text, would_settle: OPEN.would_settle, under: "added:w", place: "open:added:w" },
      { kind: "CARD", place: "o:0", text: "Sanctions may not hold." }]);
  });
  it("public: a newer result that left nothing open closes the point; a newer copy with no result (an older release's) leaves it standing", () => {
    const first = contribution({ added_path: true, result: "NARROWED", still_open: OPEN });
    expect(publicDigResultsOf(page, [first, contribution({ result: "SETTLED", settled: "It holds." })]).open_now)
      .toEqual([{ kind: "CARD", place: "o:0", text: "Sanctions may not hold." }]);
    expect(publicDigResultsOf(page, [first, contribution({})]).open_now?.[0]).toMatchObject({ kind: "STILL_OPEN", under: "added:w" });
  });
  it("without the story's own line, the judge's note (reversal_point) is not among what is open now", () => {
    const { story_short: _story, ...rest } = page;
    const noted = { ...rest, answer: { ...rest.answer, reversal_point: "The supplied concerns show the test may mislead." } } as unknown as PublicDebate;
    expect(publicDigResultsOf(noted, [contribution({ position_ref: "b1", result: "SETTLED" })]).open_now)
      .toEqual([{ kind: "CARD", place: "o:0", text: "Sanctions may not hold." }]);
  });
  it("never more than the schema allows", () => {
    const many = { ...page, answer: { residual_objections: Array.from({ length: 60 }, (_, at) => `Objection ${String(at)}.`), reversal_point: "none" } } as unknown as PublicDebate;
    expect(publicDigResultsOf(many, [contribution({ result: "SETTLED" })]).open_now).toHaveLength(DIG_RESULT_LIMITS.openNowMax);
  });
  it("the owner's map carries the added path's result and basis, and what is open now", () => {
    const debate = { public_ref: "11111111-2222-4333-8444-555555555555", contributions: [contribution({ added_path: true, result: "SETTLED", basis: "SOURCES", settled: "It holds." })],
      open_now: openNowOf({ stillOpen: [], cards: [{ place: "w", text: CARD }], dugPlaces: new Set(["w"]) }) } as unknown as PublicDebate;
    const changes = OwnerPublicChangesSchema.parse(ownerPublicChangesOf(debate));
    expect(changes.added_paths[0]).toMatchObject({ position_ref: "added:w", result: "SETTLED", basis: "SOURCES", settled: "It holds." });
    expect(changes.open_now).toEqual([]);
  });
  it("the owner's map says one company of an added path whose standing result came from a one-company dig; a later change with no result leaves it", () => {
    const one = contribution({ added_path: true, result: "SETTLED", basis: "SOURCES", settled: "It holds.", one_company: true });
    const marked = (...later: ReturnType<typeof contribution>[]) => ownerPublicChangesOf({ public_ref: "11111111-2222-4333-8444-555555555555",
      contributions: [one, ...later] } as unknown as PublicDebate).added_paths[0]!.one_company;
    expect(marked()).toBe(true);
    expect(marked(contribution({ own_rewrite: true, result: "NARROWED" }))).toBeUndefined();
    expect(marked(contribution({ own_rewrite: true, result: "NARROWED" }), contribution({ own_rewrite: true, result: "SETTLED", one_company: true }))).toBe(true);
    expect(marked(contribution({ own_rewrite: false }))).toBe(true);
  });
  const rewrite = (at: string, over: Record<string, unknown>) => PathRewriteSchema.parse({ rewrite_id: `r${at}`, dig_run_id: ROOT, dig_level: 1,
    dig_finished_at: `2026-12-02T${at}:00:00.000Z`, state: "READY", rewritten_at: `2026-12-02T${at}:05:00.000Z`, changed: true,
    text: { line: "L", summary: "S", fate: "HELD_UP" }, what_changed: ["W"], fate_before: "PARTLY_HELD", view: null, dig_paths: [], ...over });
  const version = (at: string, positionRef: string, digResult: Record<string, unknown>) => MainAnswerVersionSchema.parse({ version: Number(at), updated_at: `2026-12-02T${at}:30:00.000Z`,
    trigger: "PATH_ADDED", position_ref: positionRef, segments: [{ text: "A." }], moved: "It moved.", dig_result: digResult });
  it("a person's own debate: a dig on a path and a dig on a card, each read from what its answer serves", () => {
    const one = rewrite("10", { result: "NARROWED", basis: "SOURCES", still_open: OPEN });
    const added = version("11", "b1@run", { place: "o:0", result: "SETTLED", basis: "REASONING", settled: "It holds." });
    const read = debateOpenNowOf({ pathRewrites: { paths: [{ position_ref: "b2", current: { line: "L", summary: "S", fate: "HELD_UP" }, history: [one] }],
      changed_since: { count: 1, since_report_version: null } }, mainAnswer: { current: added, history: [added] }, change: CARD, objections: ["Sanctions may not hold."] });
    expect(read.dug_cards).toEqual([{ place: "o:0", result: "SETTLED" }]);
    expect(read.open_now).toEqual([{ kind: "STILL_OPEN", text: OPEN.text, would_settle: OPEN.would_settle, under: "b2", place: "open:b2" }, { kind: "CARD", place: "w", text: CARD }]);
    expect(debateOpenNowOf({ pathRewrites: undefined, mainAnswer: undefined, change: CARD, objections: [] })).toEqual({});
  });
  // Stage 2, Task 36: a dig on such a point from the answer's own list hangs under the main question, so nothing newer stands on the path itself.
  it("a person's own debate: a narrower point the notebook of the answer in force says is argued is offered no more, on its own path alone", () => {
    const added = version("11", "b1@run", { place: "o:0", result: "NARROWED", still_open: OPEN });
    const read = (...argued: { path_id: string | null; text: string }[]) => debateOpenNowOf({ pathRewrites: undefined, mainAnswer: { current: added, history: [added] }, change: null, objections: [], argued }).open_now!.map((item) => item.text);
    expect(read()).toEqual([OPEN.text]);
    expect(read({ path_id: "b1@run", text: OPEN.text })).toEqual([]);
    expect(read({ path_id: "b2", text: OPEN.text }, { path_id: null, text: OPEN.text }, { path_id: "b1@run", text: "Another point." })).toEqual([OPEN.text]);
  });
  it("a person's own debate: the newest result on a path decides; an older point under it is gone once a newer dig left none", () => {
    const older = version("09", "b1@run", { place: "w", result: "NARROWED", still_open: OPEN });
    const newer = rewrite("12", { result: "SETTLED", settled: "It holds." });
    const read = debateOpenNowOf({ pathRewrites: { paths: [{ position_ref: "b1@run", current: { line: "L", summary: "S", fate: "HELD_UP" }, history: [newer] }],
      changed_since: { count: 1, since_report_version: null } }, mainAnswer: { current: older, history: [older] }, change: CARD, objections: [] });
    expect(read.open_now).toEqual([]);
    // Two points on one path: only the newest stands.
    const point2 = { text: "Whether the army stays loyal.", would_settle: "Accounts of the army." };
    const both = debateOpenNowOf({ pathRewrites: { paths: [{ position_ref: "b1@run", current: { line: "L", summary: "S", fate: "HELD_UP" },
      history: [rewrite("12", { result: "NARROWED", still_open: point2 })] }], changed_since: { count: 1, since_report_version: null } },
    mainAnswer: { current: older, history: [older] }, change: CARD, objections: [] });
    expect(both.open_now).toEqual([{ kind: "STILL_OPEN", text: point2.text, would_settle: point2.would_settle, under: "b1@run", place: "open:b1@run" }]);
  });
});
