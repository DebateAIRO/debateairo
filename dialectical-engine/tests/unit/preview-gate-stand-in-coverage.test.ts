import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  PublicContributionCheckReplySchema, PublicDigCheckReplySchema, PublicReportCheckReplySchema, classifyStructuredArtifact, webDigPlannerV2ReplySchema, webDigPlannerV3ReplyIssues,
  webPlannerV2ReplyIssues, webPlannerV2ReplySchema, webReadTopReplyIssues, webReadTopReplySchema, webSuggestDigReplySchema, webSuggestReplySchema,
  webPrePickReplySchema, WEB_READ_ALL_EXAMPLE_PROMPT_CONTRACT, webReadTopExampleReplySchema
} from "@debateai/judgement";
import { mapContractNameOf, mapEngineContractNameOf, startCombineReplySchema, startFitReplySchema, startListSpec, startMergeLateSpec, startMergeSpec,
  type StartSpecContext } from "@debateai/map";
// V4 start step (Task 23): the step before Start's call sites, and the map's engine-2 angle planner its own planner asks.
import { START_CALL_SITES, mapEnginePromptContracts, startListCallSiteKey } from "@debateai/map";
import { engineMapScriptedContent } from "../support/engine-map-script.js";
import { lockedReplyLanguageExpectation, processTalkIssues, questionLanguageFromRun, replyLanguageExpectation } from "@debateai/kernel";
import type { StartMenu } from "@debateai/contract";
import { buildFramedPrompt, type FramedMaterialField, type PromptContract } from "@debateai/providers";
import {
  ReportAnswerCheckReplySchema, ReportStoryCheckReplySchema, answerUpdateCallSiteKey, classifyAnswerUpdateContent, classifyPathRewriteCheckerContent, classifyPathRewriteContent,
  classifyReportAnswerContent, classifyReportGraphicContent, classifyReportStoryContent, classifyStoryChartsContent, investigationReportCallSiteKey, pathRewriteCallSiteKey,
  END_GAME_PROSE, EndGameAttackReplySchema, EndGameCheckReplySchema, EndGameRepairAfterDigReplySchema, EndGameRepairReplySchema,
  EndGameWriteAfterDigReplySchema, EndGameWriteReplySchema, LEFTOVER_ATTACK_CALL_SITE_PREFIX, LEFTOVER_PROSE, LEFTOVER_REPLY_CALL_SITE_PREFIX,
  LeftoverAttackReplySchema, LeftoverReplyReplySchema, endGameAttackKey, pathRewriteSuggestCallSiteKey, publicReportCallSiteKey
} from "@debateai/story";
// V4 start step (Task 52): the path steps after Start, read by their own readers.
import { PATH_GAP_LIMITS, pathGapCallSiteKey, pathGapSpec } from "@debateai/map";
import { replyLanguageCheckFor, type PathId, type QuestionLanguage } from "@debateai/kernel";
import {
  PATH_OUTCOME_CHECKER_PROSE, PATH_OUTCOME_PROSE, STORY_BODY_PROSE, STORY_CHECKER_PROSE, classifyPathOutcomeCheckerContent, classifyPathOutcomeContent,
  classifyStoryContent, classifyStoryPathsCheckContent, objectionsLeftOut, parsePathOutcomeDraft, parsePathRewriteDraft, pathOutcomeCallSiteKey, pathSettlesOfDraft, storyPathsMaterial, storyPathsStoryIndex, type StoryPathsMaterialInput
} from "@debateai/story";
import { pathOutcomeMaterial } from "../../apps/runner/src/path-outcomes.js";
import { readAskClarifyReply } from "../../apps/api/src/ask-clarify.js";
import { readDigBriefReply } from "../../apps/api/src/dig-brief.js";
import { readQuestionSubjects } from "../../apps/api/src/question-check/subjects.js";
import { parseQuestionCheckAnswer } from "../../apps/api/src/question-check/verdict.js";
import { engineSealedContracts } from "../../apps/runner/src/engine-contracts.js";
import { classifyPickReply, classifyReadAllReply } from "../../apps/runner/src/web-reader-all.js";
import { callFamilyOf, practiceStepOf, recheckReply } from "../../tools/preview-practice/practice-lanes.js";
import { practiceVerdict } from "../../tools/preview-practice/practice-verdict.js";
import { LATER_CONTRACT_KINDS, laterStepContent, type LaterGateKind } from "../support/gate-later-steps.js";
import { classifyGateRequest, type StubLanguage } from "../support/preview-gate-stubs.js";

/**
 * The practice's stand-in and the practice's report must know every AI call the code can make. This file reads the contract
 * ids and the call-site names out of the code itself, so a call added tomorrow fails HERE, by name, instead of as a billed 500
 * deep inside a practice debate (the way STORY:CHARTS and PATH_REWRITE:SUGGEST went unnoticed), or as an UNMAPPED report row.
 */
const ROOT = process.cwd();
const SOURCES = [join(ROOT, "apps/runner/src"), join(ROOT, "apps/api/src"),
  ...readdirSync(join(ROOT, "packages"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => join(ROOT, "packages", entry.name, "src"))];
const sourceFiles = (folder: string): readonly string[] => {
  let entries;
  try { entries = readdirSync(folder, { withFileTypes: true }); } catch { return []; }
  return entries.flatMap((entry) => entry.isDirectory() ? sourceFiles(join(folder, entry.name))
    : /\.tsx?$/u.test(entry.name) && !/\.test\.tsx?$/u.test(entry.name) ? [join(folder, entry.name)] : []);
};
const CODE = SOURCES.flatMap(sourceFiles).map((file) => readFileSync(file, "utf8")).join("\n");
const allOf = (pattern: RegExp): readonly string[] => [...new Set([...CODE.matchAll(pattern)].map((match) => match[1]!))].sort();
const CODE_CONTRACT_IDS = allOf(/(?:\b[A-Z_0-9]*CONTRACT_ID\b[^=\n]*=\s*|\bcontractId:\s*)"([a-z][a-z0-9.-]*)"/gu);

/** Contracts the stand-in reads by the machine keys of their instruction (classifyGateRequest's last lines); the sealed ones are proved below. */
const READ_BY_INSTRUCTION = /^(?:judge\.|serve\.synthesizer\.|serve\.evaluator\.)/u;
/**
 * Contracts the stand-in leaves UNKNOWN on purpose, each with why: nothing the practice runs sends them, or only a scenario can
 * answer them. A name here is a decision somebody made; a contract on no list fails below.
 */
const NOT_ANSWERED_BY_DEFAULT: Readonly<Record<string, string>> = Object.freeze({
  "repair.structure.v1": "must return the broken reply's own text in its form: a scenario's override writes it (lg-a-structure-repair-chain)",
  "story.pack-probe.v1": "a local check of the story pack; it never reaches a provider",
  "story.storyteller.v1": "retired: a run asks v3 or v4", "story.storyteller.v2": "retired: a run asks v3 or v4",
  "story.checker.v1": "retired: a run asks v3 or v4", "story.checker.v2": "retired: a run asks v3 or v4",
  "synthesis.content-check.v1": "the API's own check on its own configured judge; the practice does not run it",
  "publication.content-check.v1": "the API's own check on its own configured judge; the practice does not run it",
  "publication.debate-clean.v1": "the cleaned version of a refused debate, beside the publication check; the practice does not run it",
  "publication.debate-clean-check.v1": "the cleaned version of a refused debate, beside the publication check; the practice does not run it",
  "support.chat-answer.v1": "the support chat is not part of a debate", "support.chat-answer.v2": "the support chat is not part of a debate",
  "support.chat-answer.v3": "the support chat is not part of a debate", "support.case-summary.v1": "the support chat is not part of a debate",
  "support.case-summary.v2": "the support chat is not part of a debate", "support.no-source-judgement.v1": "the support chat is not part of a debate",
  "evaluator.blind-judge-grade.v1": "the dormant evaluator lane's add-on", "evaluator.domain-tagger.v1": "the dormant evaluator lane's add-on",
  "evaluator.consumer-aggregate.v1": "the dormant evaluator lane's add-on",
  "ops.collided-quotes.v1": "the operator's read-only report builds a prompt only to put it to our own checks; it is never sent"
  // V4 start step (Tasks 50b, 50c): the main answer's three goal versions (report.answer.v5, report.answer.later.v5,
  // report.answer-check.v4) were on this list while they were drafts. Sealed 17 Nov, the stand-in answers them as the versions before
  // them (REPORT_ANSWER and REPORT_ANSWER_CHECK in tests/support/gate-later-steps.ts).
});

const chatOf = (contract: PromptContract, material: readonly FramedMaterialField[]): string =>
  JSON.stringify({ messages: buildFramedPrompt({ contract, material }).packet.messages });
const contractOf = (contractId: string): PromptContract => Object.freeze({ contractId, instruction: "Read the material.", answerForm: "Return one JSON object." });

describe("the gate stand-in knows every contract the code can ask", () => {
  it("found the code's contract ids (a scan that finds nothing would prove nothing)", () => {
    expect(CODE_CONTRACT_IDS.length).toBeGreaterThan(60);
    for (const id of ["story.charts.v2", "web.suggest-dig.v1", "ask.clarify.v1", "public.report-check.v1", "report.answer.v4"]) expect(CODE_CONTRACT_IDS).toContain(id);
  });

  it("every contract id in the code is answered by the stand-in, or is on the named list of those it leaves alone", () => {
    const untold = CODE_CONTRACT_IDS.filter((id) => !READ_BY_INSTRUCTION.test(id) && !Object.hasOwn(NOT_ANSWERED_BY_DEFAULT, id)
      && classifyGateRequest(chatOf(contractOf(id), [{ name: "question_line", content: "Q" }])) === "UNKNOWN");
    expect(untold, "a contract the practice's stand-in does not know: add it to tests/support/gate-later-steps.ts").toEqual([]);
  });

  it("every engine-sealed contract, read whole as the gate reads it, is a kind the stand-in answers", () => {
    const untold = engineSealedContracts().map((contract) => contract.contractId)
      .filter((_id, at) => classifyGateRequest(chatOf(engineSealedContracts()[at]!, [{ name: "question_line", content: "Q" }])) === "UNKNOWN");
    expect(untold).toEqual([]);
  });

  it("no stale row: every row and every name on the leave-alone list is still in the code", () => {
    expect(Object.keys(LATER_CONTRACT_KINDS).filter((id) => !CODE_CONTRACT_IDS.includes(id))).toEqual([]);
    expect(Object.keys(NOT_ANSWERED_BY_DEFAULT).filter((id) => !CODE_CONTRACT_IDS.includes(id))).toEqual([]);
    // A leave-alone name the stand-in does answer would be a list that lies.
    expect(Object.keys(NOT_ANSWERED_BY_DEFAULT).filter((id) => classifyGateRequest(chatOf(contractOf(id), [{ name: "question_line", content: "Q" }])) !== "UNKNOWN")).toEqual([]);
    expect(Object.keys(NOT_ANSWERED_BY_DEFAULT).filter((id) => mapContractNameOf(id) !== null || mapEngineContractNameOf(id) !== null)).toEqual([]);
  });
});

const field = (name: string, content: unknown): FramedMaterialField => ({ name, content: typeof content === "string" ? content : JSON.stringify(content) });
const PAGES = field("pages", [{ page_id: "p1" }, { page_id: "p2" }, { page_id: "p3" }]);
const REWRITE_MATERIAL = [field("question", "Q"), field("path", { line: "L", points: [{ ref: "P1", text: "A point." }] }), field("picks", [{ text: "T", marked: "AI_SUGGESTION" }]),
  field("dig_paths", [{ ref: "D1", place: 1, statement: "S", points: [{ ref: "P2", text: "Another." }] }])];
const REWRITE_INDEX = Object.freeze({ pointRefs: new Set(["P1", "P2"]), digPathRefs: ["D1"], personWords: false });
/** The end game, stage 2: the same path with an item it had settled, and a dig whose P2 stands on its path against it. */
const ITEMS_REWRITE_MATERIAL = [field("question", "Q"), field("path", { line: "L", items: [{ item: "Salt: 8 g", disputed: true, other: "9 g" }], points: [{ ref: "P1", text: "A point." }] }),
  field("picks", [{ text: "T", marked: "AI_SUGGESTION" }]), field("dig_paths", [{ ref: "D1", points: [{ ref: "P2", on: "D1", side: "against", text: "A point against." }] }])];
const sameText = (one: string, other: string): boolean => one === other;
/** Read by the reader of a rewrite in items: the item given again, and the one objection to the dig's path named; `mayGo`: in the words that let an item go. */
const itemsRewriteIssues = (version: "v3" | "v4", mayGo = false) => (content: string): readonly string[] => {
  const index = { ...REWRITE_INDEX, version,
    settles: { refs: new Map([["P1", "n1"], ["P2", "n2"]]), notTaken: new Set(["P2"]), otherPaths: new Set<string>(),
      ...(mayGo ? { mayGo: { earlier: ["Salt: 8 g"], sameWords: sameText, sameItem: sameText, namedBy: (what: string) => (what === "Salt: 8 g" ? [what] : []), notProven: () => [] } } : {}) } };
  const issues = issuesOf(classifyPathRewriteContent(content, index));
  if (issues.length > 0) return issues;
  const draft = parsePathRewriteDraft(content, index);
  const settles = pathSettlesOfDraft(draft);
  if (settles === null || JSON.stringify(settles.items) !== JSON.stringify([{ item: "Salt: 8 g", rests_on: [], disputed: true, other: "9 g" }])) return ["ITEMS_NOT_GIVEN_AGAIN"];
  return objectionsLeftOut(settles, new Set(["P2"]));
};
const REPORT_INDEX = Object.freeze({ refs: new Set(["P1"]), cardRefs: ["C1"] });
const SUGGEST_MATERIAL = [field("for", [{ ref: "f1", text: "F" }]), field("against", [{ ref: "a1", text: "A" }])];
// The step before Start (V4 start step, Task 22): read by its own specs (the combine's and the fit's by their schemas until their specs exist).
// Each language's default reply is read against a question in that language, so a reply in the wrong one fails.
const START_QUESTIONS = Object.freeze({ en: "Should the town build a second ferry pier before next summer?",
  ro: "Ar trebui orașul să construiască un al doilea debarcader înainte de vara viitoare?" });
const START_CTX = (language: StubLanguage): StartSpecContext => language === "en"
  ? { questionLine: START_QUESTIONS.en, languageName: "English", languageTag: "en", replyLanguage: replyLanguageExpectation(START_QUESTIONS.en), readingLevel: null }
  : { questionLine: START_QUESTIONS.ro, languageName: "Romanian", languageTag: "ro",
    replyLanguage: lockedReplyLanguageExpectation(questionLanguageFromRun("ro", "Romanian")!, START_QUESTIONS.ro), readingLevel: null };
const START_ANGLE = { angleId: "g1", kind: "OPPOSITE_CASE", label: "The case against", focus: "Why it could be a mistake." } as const;
const START_SUGGESTIONS = [{ viewpoint_id: "pt11", title: "Queues", question: "Do the queues matter?", why: "They are the complaint.", angle_id: "g1" },
  { viewpoint_id: "pt12", title: "Winter", question: "Does winter matter?", why: "Half the year is quiet.", angle_id: "g1" }];
const START_PRIOR: StartMenu = { menu_id: "A".repeat(22), revision: 1, language: { code: "en", name: "English" }, angles: [{ angle_id: "g1", kind: "GENERAL", label: "All" }],
  viewpoints: [{ ...START_SUGGESTIONS[0]!, repeat_ids: [] }], repeats: [], paths: [{ path_ref: "kp00", title: "Queues", question: "Do the queues matter?",
    viewpoint_ids: ["pt11"], put_together: false, is_new: false }], cards: [], suggestions: [] };
const START_LATE = [{ ...START_SUGGESTIONS[1]!, viewpoint_id: "pt21" }];
/**
 * V4 start step (Task 52): the path steps after Start. Each default reply is read by its step's own reader, in the language of a question
 * in that language (Romanian locked, as a Romanian run is), against material its step's own builder wrote, so a reply the step would
 * refuse fails here.
 */
const PATH_LOCK = (language: StubLanguage): QuestionLanguage | null => language === "en" ? null : questionLanguageFromRun("ro", "Romanian")!;
const GAP_WANTED = "A dated plan for the pier, with the cost of each step.";
const PATH_GAP_PATHS = [
  { pathId: "b1" as PathId, title: "Winter use", question: "Would the pier be used in winter?", viewpoints: ["Winter: who rides in January?"] },
  { pathId: "b2" as PathId, title: "Upkeep", question: "What would the pier cost each year?", viewpoints: ["Upkeep: what does a pier cost to keep?"] }
];
const OUTCOME_MATERIAL = pathOutcomeMaterial({
  question: { line: START_QUESTIONS.en, place: null, time: null, purpose: null, readingLevel: null, language: null },
  path: { pathId: "b1", pathNo: 1, title: "Winter use", question: "Would the pier be used in winter?",
    statement: "The pier would stand half empty in winter.", viewpoints: ["Winter: who rides in January?"],
    ownWords: ["Winter ferries run half empty."], rootNodeId: "root-1",
    points: [{ id: "n1", text: "Winter ridership falls by half.", onId: null, side: "for", trust: "SURE", disputed: false }], sources: [] },
  readingLevel: null, language: { name: "English", tag: "en" }
});
/** The end game, stage 2, Task 24: a result debate's, beside another path, one of its points an objection that stands on the path itself. */
const END_GAME_OUTCOME_MATERIAL = pathOutcomeMaterial({
  question: { line: START_QUESTIONS.en, place: null, time: null, purpose: null, readingLevel: null, language: null },
  path: { pathId: "b1", pathNo: 1, title: "Winter use", question: "Would the pier be used in winter?",
    statement: "The pier would stand half empty in winter.", viewpoints: ["Winter: who rides in January?"], ownWords: [], rootNodeId: "root-1",
    points: [{ id: "n1", text: "Winter ridership falls by half.", onId: null, side: "for", trust: "SURE", disputed: false },
      { id: "n2", text: "The count behind that figure is ten years old.", onId: null, side: "against", trust: "SURE", disputed: false }], sources: [] },
  readingLevel: null, language: { name: "English", tag: "en" }, result: true, otherPaths: PATH_GAP_PATHS
});
/** Read by the step's own reader, and naming every objection that stands on the path, or the step would send it back. */
const endGameOutcomeIssues = (content: string, language: StubLanguage): readonly string[] => {
  const index = END_GAME_OUTCOME_MATERIAL.index;
  const refused = issuesOf(classifyPathOutcomeContent(content, index, undefined, replyLanguageCheckFor(START_QUESTIONS[language], PATH_LOCK(language), PATH_OUTCOME_PROSE)));
  return refused.length > 0 ? refused : objectionsLeftOut(pathSettlesOfDraft(parsePathOutcomeDraft(content, index))!, index.settles!.direct).map((ref) => `LEFT OUT ${ref}`);
};
const STORY_PATHS_INPUT: StoryPathsMaterialInput = {
  paths: [
    { pathId: "b1", title: "Winter use", question: "Would the pier be used in winter?", author: "AI_SUGGESTION", ownWords: [],
      outcome: { state: "READY", text: { line: "The pier helps in summer only.", summary: "Winter ridership falls by half.", fate: "PARTLY_HELD" },
        what_changed: ["The arguing added the winter figure."], view: null, trust: "STILL_ARGUED", rests_on: [] } },
    { pathId: "b2", title: "Upkeep", question: "What would the pier cost each year?", author: "PERSON_OWN_VIEW",
      ownWords: ["The upkeep is the real cost."], outcome: null }
  ],
  mainAnswer: ["Build the pier for the summer months first."], mainTrust: "STILL_ARGUED", alsoRaised: [],
  points: [{ ref: "P1", text: "Winter ridership falls by half.", disputed: false }, { ref: "P2", text: "Upkeep doubles after ten years.", disputed: true }],
  questionLine: START_QUESTIONS.en, length: null, readingLevel: null, language: null
};
const STORY_PATHS_BUILT = storyPathsMaterial(STORY_PATHS_INPUT);
const STORY_PATHS_INDEX = storyPathsStoryIndex(STORY_PATHS_INPUT, STORY_PATHS_BUILT, new Set(["fixture"]), "fixture");
/** A step's material as its builder wrote it, less the question line the row's chat adds itself. */
const builtFields = (fields: readonly FramedMaterialField[]): readonly FramedMaterialField[] => fields.filter((entry) => entry.name !== "question_line");

/** A problem list: empty means the code's own reader takes the default reply. */
const issuesOf = (read: Readonly<{ parseStatus: string; parseError?: string | null }>): readonly string[] => read.parseStatus === "PARSED" ? [] : [read.parseError ?? read.parseStatus];
const zodIssues = (read: Readonly<{ success: boolean }>): readonly string[] => read.success ? [] : ["SCHEMA"];
const END_GAME_REFS: ReadonlySet<string> = new Set(["N1", "N2"]);
/** Every ref a reply of the end game names, wherever its form has one. */
const endGameRefsOf = (value: unknown, name = ""): readonly string[] => typeof value === "string"
  ? (["rests_on", "entry"].includes(name) ? [value] : [])
  : Array.isArray(value) ? value.flatMap((item) => endGameRefsOf(item, name))
    : value === null || typeof value !== "object" ? [] : Object.entries(value).flatMap(([member, held]) => endGameRefsOf(held, member));
/**
 * The end game's replies: each read by its own schema, then, over every text a person may read, by the process-talk check and in the
 * question's language, and by the refs it names: only those given, and for a writer every notebook entry once.
 */
const endGameIssues = (schema: Readonly<{ safeParse: (value: unknown) => Readonly<{ success: boolean }> }>) =>
  (content: string, language: StubLanguage): readonly string[] => {
    const reply = JSON.parse(content) as { entries?: { entry: string }[] };
    if (!schema.safeParse(reply).success) return ["SCHEMA"];
    return [...processTalkIssues(reply, END_GAME_PROSE).map((issue) => issue.message),
      ...replyLanguageCheckFor(START_QUESTIONS[language], PATH_LOCK(language), END_GAME_PROSE)(reply).map((issue) => issue.message),
      ...endGameRefsOf(reply).filter((ref) => !END_GAME_REFS.has(ref)).map((ref) => `REF ${ref}`),
      ...(reply.entries === undefined || reply.entries.map((one) => one.entry).join() === [...END_GAME_REFS].join() ? [] : ["ENTRIES"])];
  };
const END_GAME_NOTEBOOK = field("notebook", [{ ref: "N1" }, { ref: "N2" }]);
/** Stage 2: N1 is settled and N2 still open, so the writer says what N2 would change, in the question's language, and nothing of N1. */
const END_GAME_NOTEBOOK_WITH_OPEN = field("notebook", [{ ref: "N1", status: "settled" }, { ref: "N2", status: "still open" }]);
const endGameV2Issues = (schema: Parameters<typeof endGameIssues>[0]) => (content: string, language: StubLanguage): readonly string[] => {
  const said = (JSON.parse(content) as { would_change?: { entry: string; text: string | null }[] }).would_change ?? [];
  return [...endGameIssues(schema)(content, language), ...(said.length === 1 && said[0]!.entry === "N2" && (said[0]!.text ?? "") !== "" ? [] : ["WOULD_CHANGE"])];
};
/** The two calls on what the debate left open: each by its own schema, then its texts as the end game's are. */
const leftoverIssues = (schema: Parameters<typeof endGameIssues>[0]) => (content: string, language: StubLanguage): readonly string[] => {
  const reply: unknown = JSON.parse(content);
  if (!schema.safeParse(reply).success) return ["SCHEMA"];
  return [...processTalkIssues(reply, LEFTOVER_PROSE), ...replyLanguageCheckFor(START_QUESTIONS[language], PATH_LOCK(language), LEFTOVER_PROSE)(reply)]
    .map((issue) => issue.message);
};
type Row = Readonly<{ kind: LaterGateKind; id: string; material: readonly FramedMaterialField[]; accept: (content: string, language: StubLanguage) => readonly string[] }>;
const ROWS: readonly Row[] = [
  { kind: "STORY_CHARTS", id: "story.charts.v2", material: [], accept: (content) => issuesOf(classifyStoryChartsContent(content)) },
  { kind: "SUGGESTIONS", id: "web.suggest.v1", material: SUGGEST_MATERIAL, accept: (content) => issuesOf(classifyStructuredArtifact(content, webSuggestReplySchema, undefined)) },
  { kind: "SUGGESTIONS", id: "web.suggest-dig.v1", material: SUGGEST_MATERIAL, accept: (content) => issuesOf(classifyStructuredArtifact(content, webSuggestDigReplySchema, undefined)) },
  { kind: "PATH_REWRITE_WRITER", id: "path-rewrite.writer.v2", material: REWRITE_MATERIAL, accept: (content) => issuesOf(classifyPathRewriteContent(content, REWRITE_INDEX)) },
  { kind: "PATH_REWRITE_WRITER", id: "path-rewrite.writer.v4", material: [...REWRITE_MATERIAL, field("dug", { kind: "a point under a path", text: "T" })],
    accept: (content) => issuesOf(classifyPathRewriteContent(content, { ...REWRITE_INDEX, version: "v4", dugText: "T", newPath: false })) },
  { kind: "PATH_REWRITE_CHECKER", id: "path-rewrite.checker.v2", material: [], accept: (content) => issuesOf(classifyPathRewriteCheckerContent(content)) },
  { kind: "PATH_REWRITE_WRITER", id: "path-rewrite.writer.end-game.v1", material: ITEMS_REWRITE_MATERIAL, accept: itemsRewriteIssues("v4") },
  { kind: "PATH_REWRITE_CHECKER", id: "path-rewrite.checker.end-game.v1", material: [], accept: (content) => issuesOf(classifyPathRewriteCheckerContent(content, undefined, undefined, "v4", true)) },
  { kind: "PATH_REWRITE_WRITER", id: "path-rewrite.climb-writer.end-game.v1", material: ITEMS_REWRITE_MATERIAL, accept: itemsRewriteIssues("v3") },
  { kind: "PATH_REWRITE_CHECKER", id: "path-rewrite.climb-checker.end-game.v1", material: [], accept: (content) => issuesOf(classifyPathRewriteCheckerContent(content, undefined, undefined, "v3", true)) },
  { kind: "PATH_REWRITE_WRITER", id: "path-rewrite.writer.end-game.v2", material: ITEMS_REWRITE_MATERIAL, accept: itemsRewriteIssues("v4", true) },
  { kind: "PATH_REWRITE_CHECKER", id: "path-rewrite.checker.end-game.v2", material: [], accept: (content) => issuesOf(classifyPathRewriteCheckerContent(content, undefined, undefined, "v4", true)) },
  { kind: "PATH_REWRITE_WRITER", id: "path-rewrite.climb-writer.end-game.v2", material: ITEMS_REWRITE_MATERIAL, accept: itemsRewriteIssues("v3", true) },
  { kind: "PATH_REWRITE_CHECKER", id: "path-rewrite.climb-checker.end-game.v2", material: [], accept: (content) => issuesOf(classifyPathRewriteCheckerContent(content, undefined, undefined, "v3", true)) },
  { kind: "REPORT_ANSWER", id: "report.answer.v4", material: [], accept: (content) => issuesOf(classifyReportAnswerContent(content, REPORT_INDEX)) },
  { kind: "REPORT_ANSWER", id: "report.answer.later.v4", material: [], accept: (content) => issuesOf(classifyReportAnswerContent(content, REPORT_INDEX)) },
  { kind: "REPORT_ANSWER", id: "answer-update.later.follow-ups.v1", material: [],
    accept: (content) => issuesOf(classifyAnswerUpdateContent(content, { ...REPORT_INDEX, update: { addsPath: false, dugText: null } })) },
  { kind: "REPORT_ANSWER_CHECK", id: "report.answer-check.v3", material: [], accept: (content) => zodIssues(ReportAnswerCheckReplySchema.safeParse(JSON.parse(content))) },
  { kind: "REPORT_STORY", id: "report.story.v1", material: [], accept: (content) => issuesOf(classifyReportStoryContent(content, REPORT_INDEX)) },
  { kind: "REPORT_STORY_CHECK", id: "report.story-check.v1", material: [], accept: (content) => zodIssues(ReportStoryCheckReplySchema.safeParse(JSON.parse(content))) },
  { kind: "REPORT_GRAPHIC", id: "report.graphic.v1", material: [], accept: (content) => issuesOf(classifyReportGraphicContent(content)) },
  // A main-answer update asks the report's answer in a form of its own.
  { kind: "REPORT_ANSWER", id: "answer-update.v1", material: [],
    accept: (content) => issuesOf(classifyAnswerUpdateContent(content, { ...REPORT_INDEX, update: { addsPath: false, dugText: null } })) },
  // The end game, stage 1: its writer and its repair, each also after a dig, its check and an attack on it.
  { kind: "END_GAME_WRITE", id: "end-game.write.v1", material: [END_GAME_NOTEBOOK], accept: endGameIssues(EndGameWriteReplySchema) },
  { kind: "END_GAME_WRITE", id: "end-game.write.after-dig.v1", material: [END_GAME_NOTEBOOK], accept: endGameIssues(EndGameWriteAfterDigReplySchema) },
  { kind: "END_GAME_CHECK", id: "end-game.check.v1", material: [], accept: endGameIssues(EndGameCheckReplySchema) },
  { kind: "END_GAME_ATTACK", id: "end-game.attack.v1", material: [], accept: endGameIssues(EndGameAttackReplySchema) },
  { kind: "END_GAME_REPAIR", id: "end-game.repair.v1", material: [END_GAME_NOTEBOOK], accept: endGameIssues(EndGameRepairReplySchema) },
  { kind: "END_GAME_REPAIR", id: "end-game.repair.after-dig.v1", material: [END_GAME_NOTEBOOK], accept: endGameIssues(EndGameRepairAfterDigReplySchema) },
  // Stage 2: the same four, which also say what each entry still open or not argued would change.
  { kind: "END_GAME_WRITE", id: "end-game.write.v2", material: [END_GAME_NOTEBOOK_WITH_OPEN], accept: endGameV2Issues(EndGameWriteReplySchema) },
  { kind: "END_GAME_WRITE", id: "end-game.write.after-dig.v2", material: [END_GAME_NOTEBOOK_WITH_OPEN], accept: endGameV2Issues(EndGameWriteAfterDigReplySchema) },
  { kind: "END_GAME_REPAIR", id: "end-game.repair.v2", material: [END_GAME_NOTEBOOK_WITH_OPEN], accept: endGameV2Issues(EndGameRepairReplySchema) },
  { kind: "END_GAME_REPAIR", id: "end-game.repair.after-dig.v2", material: [END_GAME_NOTEBOOK_WITH_OPEN], accept: endGameV2Issues(EndGameRepairAfterDigReplySchema) },
  { kind: "LEFTOVER_ATTACK", id: "leftover.attack.v1", material: [field("open_point", "Q")], accept: leftoverIssues(LeftoverAttackReplySchema) },
  { kind: "LEFTOVER_REPLY", id: "leftover.reply.v1", material: [field("open_point", "Q"), field("proposal", { change: null, why: "Q" })],
    accept: leftoverIssues(LeftoverReplyReplySchema) },
  { kind: "CONTRIBUTION_CHECK", id: "public.contribution-check.v1", material: [], accept: (content) => zodIssues(PublicContributionCheckReplySchema.safeParse(JSON.parse(content))) },
  { kind: "DIG_CHECK", id: "public.dig-check.v1", material: [], accept: (content) => zodIssues(PublicDigCheckReplySchema.safeParse(JSON.parse(content))) },
  { kind: "PUBLIC_REPORT_CHECK", id: "public.report-check.v1", material: [], accept: (content) => zodIssues(PublicReportCheckReplySchema.safeParse(JSON.parse(content))) },
  { kind: "ASK_CLARIFY", id: "ask.clarify.v1", material: [], accept: (content) => readAskClarifyReply(content)?.purpose === null ? ["NO_PURPOSE"] : [] },
  { kind: "DIG_BRIEF", id: "dig.brief.v1", material: [], accept: (content) => readDigBriefReply(content) === null ? ["UNREADABLE"] : [] },
  { kind: "DIG_BRIEF", id: "dig.brief.v2", material: [], accept: (content) => readDigBriefReply(content) === null ? ["UNREADABLE"] : [] },
  // 2026-11-02: on the preview the question check goes through the gate (it was on the leave-alone list as "the API's own check on
  // its own configured judge", which hid that the test site's check could never run). Read by the check's own strict parser.
  { kind: "QUESTION_CHECK", id: "question.start-check.v2", material: [], accept: (content) => {
    const read = parseQuestionCheckAnswer(content, String((JSON.parse(content) as { call?: unknown }).call), readQuestionSubjects().map((subject) => subject.id));
    return read.ok && read.subject === "NONE" && read.healthy ? [] : [read.ok ? "NOT_HEALTHY" : read.code];
  } },
  // The same check given the subjects judged only for text that will be public (a Free question, a dig on a public debate).
  { kind: "QUESTION_CHECK", id: "question.start-check.v2.public-text", material: [], accept: (content) => {
    const read = parseQuestionCheckAnswer(content, String((JSON.parse(content) as { call?: unknown }).call), readQuestionSubjects().map((subject) => subject.id));
    return read.ok && read.subject === "NONE" && read.healthy ? [] : [read.ok ? "NOT_HEALTHY" : read.code];
  } },
  { kind: "WEB_PLAN", id: "web.plan.v2", material: [field("answers", [{ answer_id: "a1" }])], accept: (content) => {
    const read = webPlannerV2ReplySchema.safeParse(JSON.parse(content));
    return read.success ? webPlannerV2ReplyIssues(read.data, ["a1"], null).map((issue) => issue.message) : ["SCHEMA"];
  } },
  { kind: "WEB_DIG_PLAN", id: "web.plan-dig.v4", material: [], accept: (content) => {
    const read = webDigPlannerV2ReplySchema.safeParse(JSON.parse(content));
    return read.success ? webDigPlannerV3ReplyIssues(read.data, null).map((issue) => issue.message) : ["SCHEMA"];
  } },
  { kind: "WEB_READ_ALL", id: "web.read-all.v3", material: [PAGES], accept: (content) => issuesOf(classifyReadAllReply(content, ["p1", "p2", "p3"])) },
  { kind: "WEB_PREPICK", id: "web.prepick.v1", material: [field("top_count", "2"), PAGES], accept: (content) => zodIssues(webPrePickReplySchema.safeParse(JSON.parse(content))) },
  { kind: "WEB_PICK", id: "web.pick.v2", material: [field("top_count", "3"), PAGES], accept: (content) => issuesOf(classifyPickReply(content, ["p1", "p2", "p3"])) },
  { kind: "WEB_READ_TOP", id: "web.read-top.v2", material: [PAGES], accept: (content) => {
    const read = webReadTopReplySchema.safeParse(JSON.parse(content));
    return read.success ? webReadTopReplyIssues(read.data, ["p1", "p2", "p3"]).map((issue) => issue.message) : ["SCHEMA"];
  } },
  // The end game, stage 2 (Task 27): each page's complete examples stand in a member of their own; a reader 1 that leaves it out is usable,
  // so its presence is asked for here.
  { kind: "WEB_READ_ALL", id: "web.read-all.result.v2", material: [PAGES], accept: (content) => [
    ...issuesOf(classifyReadAllReply(content, ["p1", "p2", "p3"], undefined, WEB_READ_ALL_EXAMPLE_PROMPT_CONTRACT)),
    ...(JSON.parse(content) as { pages: object[] }).pages.flatMap((page) => Object.hasOwn(page, "examples") ? [] : ["NO_EXAMPLES"])] },
  { kind: "WEB_READ_TOP", id: "web.read-top.result.v2", material: [PAGES], accept: (content) => {
    const read = webReadTopExampleReplySchema.safeParse(JSON.parse(content));
    return read.success ? webReadTopReplyIssues(read.data, ["p1", "p2", "p3"]).map((issue) => issue.message) : ["SCHEMA"];
  } },
  { kind: "START_LIST", id: "start.list.v1", material: [field("angles", [{ angle_id: "g1", label: START_ANGLE.label, focus: START_ANGLE.focus }])],
    accept: (content, language) => issuesOf(startListSpec(START_CTX(language), [START_ANGLE], 1).classify(content)) },
  { kind: "START_MERGE", id: "start.merge.v1", material: [field("said", []), field("suggestions", START_SUGGESTIONS.map((one) => ({ id: one.viewpoint_id,
    title: one.title, question: one.question, why: one.why })))],
    accept: (content, language) => issuesOf(startMergeSpec(START_CTX(language), { said: [], viewpoints: START_SUGGESTIONS }).classify(content)) },
  { kind: "START_MERGE_LATE", id: "start.merge-late.v1", material: [field("said", []), field("new_suggestions", [{ id: "pt21", title: "Winter",
    question: "Does winter matter?", why: "Half the year is quiet." }])],
  accept: (content, language) => issuesOf(startMergeLateSpec(START_CTX(language), { said: [], prior: START_PRIOR, viewpoints: START_LATE }).classify(content)) },
  { kind: "START_COMBINE", id: "start.combine.v1", material: [], accept: (content) => zodIssues(startCombineReplySchema.safeParse(JSON.parse(content))) },
  { kind: "START_FIT", id: "start.fit.v1", material: [], accept: (content) => zodIssues(startFitReplySchema.safeParse(JSON.parse(content))) },
  // V4 start step (Task 52): the gap round after Start, each path's answer so far (writer and checker) and the path run's story and its
  // check (see PATH_LOCK above).
  { kind: "PATH_GAP", id: "map.gap-paths.v1", material: [field("paths", PATH_GAP_PATHS.map((path) => ({ id: path.pathId, title: path.title,
    question: path.question, viewpoints: path.viewpoints }))), field("already_raised", [])],
  accept: (content, language) => issuesOf(pathGapSpec(START_CTX(language), { paths: PATH_GAP_PATHS, alreadyRaised: [],
    room: PATH_GAP_LIMITS.pointsPerRoundMax }).classify(content)) },
  // The end game, stage 2 (Task 23): the same round, told what the person asked for.
  { kind: "PATH_GAP", id: "map.gap-paths.end-game.v1", material: [field("wanted", GAP_WANTED), field("paths", PATH_GAP_PATHS.map((path) => ({ id: path.pathId,
    title: path.title, question: path.question, viewpoints: path.viewpoints }))), field("already_raised", [])],
  accept: (content, language) => issuesOf(pathGapSpec({ ...START_CTX(language), wanted: GAP_WANTED }, { paths: PATH_GAP_PATHS, alreadyRaised: [],
    room: PATH_GAP_LIMITS.pointsPerRoundMax }).classify(content)) },
  { kind: "PATH_OUTCOME_WRITER", id: "path.outcome.v1", material: builtFields(OUTCOME_MATERIAL.fields),
    accept: (content, language) => issuesOf(classifyPathOutcomeContent(content, OUTCOME_MATERIAL.index, undefined,
      replyLanguageCheckFor(START_QUESTIONS[language], PATH_LOCK(language), PATH_OUTCOME_PROSE))) },
  { kind: "PATH_OUTCOME_WRITER", id: "path.outcome.end-game.v1", material: builtFields(END_GAME_OUTCOME_MATERIAL.fields), accept: endGameOutcomeIssues },
  { kind: "PATH_OUTCOME_CHECKER", id: "path.outcome-check.end-game.v1", material: [],
    accept: (content, language) => issuesOf(classifyPathOutcomeCheckerContent(content, undefined,
      replyLanguageCheckFor(START_QUESTIONS[language], PATH_LOCK(language), PATH_OUTCOME_CHECKER_PROSE), true)) },
  { kind: "PATH_OUTCOME_CHECKER", id: "path.outcome-check.v1", material: [],
    accept: (content, language) => issuesOf(classifyPathOutcomeCheckerContent(content, undefined,
      replyLanguageCheckFor(START_QUESTIONS[language], PATH_LOCK(language), PATH_OUTCOME_CHECKER_PROSE))) },
  { kind: "STORY_PATHS", id: "story.paths.v6", material: builtFields(STORY_PATHS_BUILT.fields),
    accept: (content, language) => issuesOf(classifyStoryContent(content, STORY_PATHS_INDEX, undefined,
      replyLanguageCheckFor(START_QUESTIONS[language], PATH_LOCK(language), STORY_BODY_PROSE))) },
  { kind: "STORY_PATHS", id: "story.paths.v7", material: builtFields(STORY_PATHS_BUILT.fields),
    accept: (content, language) => issuesOf(classifyStoryContent(content, STORY_PATHS_INDEX, undefined,
      replyLanguageCheckFor(START_QUESTIONS[language], PATH_LOCK(language), STORY_BODY_PROSE))) },
  { kind: "STORY_PATHS_CHECK", id: "story.paths-check.v6", material: [],
    accept: (content, language) => issuesOf(classifyStoryPathsCheckContent(content, undefined,
      replyLanguageCheckFor(START_QUESTIONS[language], PATH_LOCK(language), STORY_CHECKER_PROSE))) }
];

describe("the stand-in's default replies pass the code's own readers", () => {
  it("covers every kind", () => {
    expect(new Set(ROWS.map((row) => row.kind))).toEqual(new Set(Object.values(LATER_CONTRACT_KINDS)));
  });

  for (const language of ["en", "ro"] as readonly StubLanguage[]) {
    it.each(ROWS.map((row) => [row.id, row] as const))(`${language}: %s`, (_id, row) => {
      const chat = chatOf(contractOf(row.id), [...row.material, field("question_line", "Q")]);
      expect(classifyGateRequest(chat)).toBe(row.kind);
      expect(row.accept(laterStepContent(row.kind, chat, language), language)).toEqual([]);
    });
  }

  // The end game, stage 2: stage 1's result writer is asked by no new debate; the stand-in still answers it in its own form, with one text.
  it("path.outcome.result.v1: today's reply with settled beside it; no other writer's reply has that member", () => {
    const replyTo = (id: string) => JSON.parse(laterStepContent("PATH_OUTCOME_WRITER", chatOf(contractOf(id), builtFields(OUTCOME_MATERIAL.fields)), "en")) as Record<string, unknown>;
    const today = replyTo("path.outcome.v1");
    expect(replyTo("path.outcome.result.v1")).toEqual({ ...today, settled: expect.stringMatching(/\S/u) });
    expect(today).not.toHaveProperty("settled");
    expect(replyTo("path.outcome.end-game.v1")).not.toHaveProperty("settled");
  });

  // V4 start step (Task 52): not vacuous: the path rows read the reply's language, so the English reply to a Romanian question is refused.
  it.each(["PATH_GAP", "PATH_OUTCOME_WRITER", "STORY_PATHS", "END_GAME_WRITE", "END_GAME_REPAIR", "LEFTOVER_ATTACK", "LEFTOVER_REPLY"] as const)("%s: the English reply to a Romanian question is refused", (kind) => {
    const row = ROWS.find((candidate) => candidate.kind === kind)!;
    const chat = chatOf(contractOf(row.id), [...row.material, field("question_line", "Q")]);
    expect(row.accept(laterStepContent(kind, chat, "en"), "ro")).not.toEqual([]);
  });
});

/** Every call-site name, as the code builds it, with the family the report names it by and a default reply to re-check. */
const SITES: readonly (readonly [string, string, LaterGateKind | null])[] = [
  ["STORY:CHARTS:1", "STORY_CHARTS", "STORY_CHARTS"],
  [pathRewriteSuggestCallSiteKey(1), "SUGGESTIONS", "SUGGESTIONS"],
  [pathRewriteCallSiteKey("WRITER", 1), "PATH_REWRITE", "PATH_REWRITE_WRITER"],
  [pathRewriteCallSiteKey("CHECKER", 1), "PATH_REWRITE", "PATH_REWRITE_CHECKER"],
  [pathRewriteCallSiteKey("WRITER", 1, "PATH_CLIMB"), "PATH_CLIMB", "PATH_REWRITE_WRITER"],
  [pathRewriteCallSiteKey("CHECKER", 2, "PATH_CLIMB"), "PATH_CLIMB", "PATH_REWRITE_CHECKER"],
  [investigationReportCallSiteKey("ANSWER", 1), "REPORT", "REPORT_ANSWER"],
  [investigationReportCallSiteKey("ANSWER_ASKED", 1), "REPORT", "REPORT_ANSWER"],
  [investigationReportCallSiteKey("ANSWER_CHECK", 1), "REPORT", "REPORT_ANSWER_CHECK"],
  [investigationReportCallSiteKey("STORY", 1), "REPORT", "REPORT_STORY"],
  [investigationReportCallSiteKey("STORY_CHECK", 1), "REPORT", "REPORT_STORY_CHECK"],
  [investigationReportCallSiteKey("GRAPHIC", 1), "REPORT", "REPORT_GRAPHIC"],
  [answerUpdateCallSiteKey("ANSWER", 1), "ANSWER_UPDATE", "REPORT_ANSWER"],
  [answerUpdateCallSiteKey("ANSWER_CHECK", 1), "ANSWER_UPDATE", "REPORT_ANSWER_CHECK"],
  [publicReportCallSiteKey("ANSWER", 1), "PUBLIC_REPORT", "REPORT_ANSWER"],
  [publicReportCallSiteKey("STORY_CHECK", 1), "PUBLIC_REPORT", "REPORT_STORY_CHECK"],
  ["CONTRIBUTION_CHECK:CHECKER:1", "CONTRIBUTION_CHECK", "CONTRIBUTION_CHECK"],
  ["WEB:plan", "WEB", "WEB_PLAN"], ["WEB:plan:seat:runnerUp", "WEB", "WEB_PLAN"], ["WEB:plan:2", "WEB", "WEB_DIG_PLAN"],
  ["WEB:read1:0:0", "WEB", "WEB_READ_ALL"], ["WEB:pick:0", "WEB", "WEB_PICK"], ["WEB:read-top:0:2", "WEB", "WEB_READ_TOP"], ["WEB:prepick:0", "WEB", "WEB_PREPICK"],
  ["WEB_RESEARCHED:read1", "WEB_RESEARCHED", "WEB_READ_ALL"], ["WEB_RESEARCHED:read-top:2", "WEB_RESEARCHED", "WEB_READ_TOP"],
  // V4 start step (Task 23): the step before Start's six call sites. The angle planner asks map.angles.v2, so it has no later-step kind (null):
  // its default reply is the map's own.
  [START_CALL_SITES.angles, "START", null], [startListCallSiteKey(1), "START", "START_LIST"], [START_CALL_SITES.merge, "START", "START_MERGE"],
  [START_CALL_SITES.mergeLate, "START", "START_MERGE_LATE"], [START_CALL_SITES.combine, "START", "START_COMBINE"], [START_CALL_SITES.fit, "START", "START_FIT"],
  // V4 start step (Task 52): the gap round after Start is a map call; a path's answer so far has a family of its own.
  [pathGapCallSiteKey(1), "MAP", "PATH_GAP"], [pathOutcomeCallSiteKey("WRITER", 1, 1), "PATH_OUTCOME", "PATH_OUTCOME_WRITER"],
  [pathOutcomeCallSiteKey("CHECKER", 3, 2), "PATH_OUTCOME", "PATH_OUTCOME_CHECKER"],
  // The end game: an attacker's call; the answer's own writer, repair and check, on the main answer's keys.
  [endGameAttackKey(1, 0), "ENDGAME", "END_GAME_ATTACK"], [endGameAttackKey(2, 2), "ENDGAME", "END_GAME_ATTACK"],
  ["COMPOSER:SYNTHESIZER:INITIAL:1", "SYNTHESIZER", "END_GAME_WRITE"], ["COMPOSER:SYNTHESIZER:RETRY:2", "SYNTHESIZER", "END_GAME_REPAIR"],
  ["POST_COMPOSE_R9:EVALUATOR:1", "EVALUATOR", "END_GAME_CHECK"],
  // Its stage 2: the two calls on one thing the debate left open.
  [`${LEFTOVER_ATTACK_CALL_SITE_PREFIX}1`, "LEFTOVER", "LEFTOVER_ATTACK"], [`${LEFTOVER_REPLY_CALL_SITE_PREFIX}12`, "LEFTOVER", "LEFTOVER_REPLY"]
];
const SITE_CHAT = (kind: LaterGateKind): string => {
  const row = ROWS.find((candidate) => candidate.kind === kind)!;
  return chatOf(contractOf(row.id), [...row.material, field("question_line", "Q")]);
};
/** A site with no later-step kind (the start step's angle planner) is answered as the map's engine-2 angle planner is. */
const SITE_REPLY = (kind: LaterGateKind | null): string => kind === null
  ? engineMapScriptedContent(mapEnginePromptContracts().angles.contractId, [field("question_line", "Q")])!
  : laterStepContent(kind, SITE_CHAT(kind), "en");

describe("the practice's report names every call site", () => {
  // The end game's attack prefix is named END_GAME_ATTACK_PREFIX and has two words.
  const prefixes = allOf(/\b[A-Z_]*(?:CALL_SITE|ATTACK)_PREFIX\b[^=\n]*=\s*"([A-Z_:]+:)"/gu);
  const patterns = allOf(/\b[A-Z_]*CALL_SITE\b[^=\n]*=\s*\/\^([A-Z_]+:)/gu);

  it("found the code's call-site families (a scan that finds nothing would prove nothing)", () => {
    expect(prefixes).toEqual(expect.arrayContaining(["ANSWER_UPDATE:", "CONTRIBUTION_CHECK:", "INVESTIGATION_REPORT:", "PATH_CLIMB:", "PATH_REWRITE:", "PUBLIC_REPORT:", "WEB_RESEARCHED:",
      // V4 start step (Task 23).
      "START:",
      // The end game, stage 1.
      "ENDGAME:ATTACK:",
      // Its stage 2.
      "LEFTOVER:ATTACK:", "LEFTOVER:REPLY:"]));
    expect(patterns).toEqual(expect.arrayContaining(["PATH_REWRITE:", "PUBLIC_REPORT:"]));
  });

  it("no family in the code reads as UNMAPPED", () => {
    // STORY: names no job by itself: its three jobs are read by their second word, STORYTELLER, CHECKER and CHARTS.
    expect([...prefixes, ...patterns].filter((family) => family !== "STORY:" && callFamilyOf(`${family}WRITER:1`) === "UNMAPPED")).toEqual([]);
    for (const site of ["STORY:STORYTELLER:1", "STORY:CHECKER:1", "STORY:CHARTS:1"]) expect(callFamilyOf(site)).not.toBe("UNMAPPED");
  });

  it.each(SITES.map((site) => [site[0], site] as const))("%s has its family and step, and its reply is re-checked by its own form", (key, [, family, kind]) => {
    expect(callFamilyOf(key)).toBe(family);
    expect(practiceStepOf(key)).not.toBe("UNMAPPED");
    const reply = SITE_REPLY(kind);
    expect(recheckReply(key, reply)).toEqual({ family, issues: [] });
    // A try that repairs it is read as the step it repairs, its own family staying STRUCTURE_REPAIR.
    expect(recheckReply(`REPAIR:STRUCTURE:${key}`, reply)).toEqual({ family: "STRUCTURE_REPAIR", issues: [] });
    // Control: a reply of no form is refused, and refused as that step's, never as UNMAPPED.
    const refused = recheckReply(key, "{\"nothing\":1}").issues;
    expect(refused.length).toBeGreaterThan(0);
    expect(refused).not.toContain("UNMAPPED");
  });

  it("an answer's reply is read by its own form: an end game with a member missing is refused as an end game, an ordinary answer as ever", () => {
    const broken = JSON.stringify({ ...JSON.parse(SITE_REPLY("END_GAME_WRITE")) as object, title: undefined });
    expect(recheckReply("COMPOSER:SYNTHESIZER:INITIAL:1", broken).issues).toEqual(["invalid_type@title"]);
    expect(recheckReply("POST_COMPOSE_R9:EVALUATOR:1", "{\"gaps\":[{}]}").issues.join()).toContain("gaps.0.gap");
    expect(recheckReply("POST_COMPOSE_R9:EVALUATOR:1", "{\"satisfied\":true}").issues.join()).not.toContain("gaps");
  });

  it("readers 2 and 3's reply is read by either of its forms: with a page's examples or without; a member of neither is refused", () => {
    const today = JSON.parse(SITE_REPLY("WEB_READ_TOP")) as { pages: object[] };
    const withExamples = (examples: unknown) => JSON.stringify({ ...today, pages: today.pages.map((page) => ({ ...page, examples })) });
    for (const key of ["WEB:read-top:0:2", "WEB:read-top:1:3"]) {
      expect(recheckReply(key, JSON.stringify(today)).issues).toEqual([]);
      expect(recheckReply(key, withExamples(["Butter 180 g"])).issues).toEqual([]);
      expect(recheckReply(key, withExamples([])).issues).toEqual([]);
      expect(recheckReply(key, withExamples("Butter 180 g")).issues.length).toBeGreaterThan(0);
      expect(recheckReply(key, JSON.stringify({ ...today, examples: [] })).issues.length).toBeGreaterThan(0);
    }
    // "Add to researched" asks today's readers: a reply with examples is not its form.
    expect(recheckReply("WEB_RESEARCHED:read-top:2", withExamples([])).issues.length).toBeGreaterThan(0);
  });

  it("an attack on the answer has its own family and runs at the answer checker's step", () => {
    for (const key of [endGameAttackKey(1, 0), endGameAttackKey(2, 2)]) {
      expect(callFamilyOf(key)).toBe("ENDGAME");
      expect(practiceStepOf(key)).toBe("answer_checker");
    }
  });

  it("the two calls on what the debate left open share a family and run at the step of a point for or against", () => {
    for (const key of [`${LEFTOVER_ATTACK_CALL_SITE_PREFIX}1`, `${LEFTOVER_REPLY_CALL_SITE_PREFIX}1`]) {
      expect(callFamilyOf(key)).toBe("LEFTOVER");
      expect(practiceStepOf(key)).toBe("pros_cons");
    }
  });

  it("a call the report cannot name keeps the practice from passing: NOT_PROVEN, by its name", () => {
    const base = { harnessError: null, completed: true, servedAnswer: true, storyOutcome: "READY", formatFailures: 0, failedCalls: 0, gateHalted: false,
      gateStopped: false, notExercisedModels: [], unbilledRefusals: 0, p90ByModel: {} } as const;
    expect(practiceVerdict(base).verdict).toBe("PASS");
    expect(practiceVerdict({ ...base, unmappedCallSites: ["NEW:SITE:1"] })).toMatchObject({ verdict: "NOT_PROVEN", reasons: ["CALL_SITE_UNMAPPED:NEW:SITE:1"] });
  });
});
