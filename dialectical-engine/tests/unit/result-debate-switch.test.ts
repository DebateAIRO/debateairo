// tests/unit/result-debate-switch.test.ts
// Intent first, part 2, Task 5: the runner's switch. A debate whose person asked to be given a thing (a stored answer marked `result`)
// asks the result wordings of Tasks 1-4 at every path call site: the list writers, the paths' web step, each path's opening, its round-1
// points, and each path's answer so far. The end game, stage 2 (Task 21): every arguing leg of a path works on the answer (`answerLegOf`), a
// marked dig's too, and only the opening still carries `result`. The flag is read once
// per run by `answerRoleOfRun` (tests/unit/answer-role.test.ts) from what the run itself stores: its stored ask (the API's dig mark, `dig_run`)
// and its stored step-2 lines, so a copy that resumes reads the same value; a dig and every run without paths keep false. The pure
// helpers (`resultDebateOf`, `answerLegOf`, the dig mark's reader) are pinned by their values; the wiring in the runner's and the API's
// bodies was pinned as text when this file was written, and those pins are kept (newer wiring is pinned by the calls made and the
// values stored: tests/unit/start-paths-submit.test.ts pins the dig mark submit hands startRun).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { purposeLinesAskForResult } from "@debateai/contract";
import { RESULT_LEG_SEALED_CONTRACTS, WEB_RESULT_SEALED_CONTRACTS } from "@debateai/judgement";
import { START_LIST_RESULT_SEALED_CONTRACTS } from "@debateai/map";
import { END_GAME_SEALED_CONTRACTS, PATH_OUTCOME_RESULT_SEALED_CONTRACTS } from "@debateai/story";
import { ENGINE_SEALED_CONTRACT_IDS, engineSealedContracts } from "../../apps/runner/src/engine-contracts.js";
import {
  DIG_RUN_ASK_CONTRACT_MEMBER, HELD_ROUNDS_ASK_CONTRACT_MEMBER, OWN_EXAMPLES_ASK_CONTRACT_MEMBER, answerLegOf, answerRoleOfRun, digRunOfAskContract, gapWantedOf,
  holdsRoundsOf, judgesWantedOf, leftoverPlacesOf, readsOwnExamplesOf, resultDebateOf, writesEndGameOf
} from "../../apps/runner/src/result-debate.js";
import { digAskContractMember, ownExamplesAskContractMember, startAskContractMember, type AskStart } from "../../apps/api/src/start-paths-at-ask.js";
import { readmittedAskContract, type ReadmissionPlan } from "../../apps/api/src/readmission.js";
import type { PurposeLines } from "@debateai/contract";
import {
  END_GAME_ATTACKERS_START, computeStructuralCeilingBasis, debateShapePolicyStartValues, debateShapeStartStepStartValues, resolveDebateShapeV2, webSitesOf,
  type DebateShapePolicy
} from "@debateai/register";
import type { ShapeLegKind } from "../../apps/runner/src/shape-plan.js";

const RUNNER = readFileSync(new URL("../../apps/runner/src/index.ts", import.meta.url), "utf8");
const API = readFileSync(new URL("../../apps/api/src/index.ts", import.meta.url), "utf8");
/** The text of the runner from `start` to the first `end` after it. */
const sliceOf = (start: string, end: string): string => {
  const at = RUNNER.indexOf(start);
  expect(at, start).toBeGreaterThan(0);
  return RUNNER.slice(at, RUNNER.indexOf(end, at) + end.length);
};

describe("answerLegOf: what an arguing leg stands on, in a path debate that works for an answer", () => {
  const KINDS: readonly ShapeLegKind[] = ["POINT", "REPLY", "DEFENCE", "CROSS"];

  it("a point tests the answer itself; a reply and a defence follow the side their parent speaks on; a cross-reply is never marked", () => {
    for (const role of ["FIRST", "DIG"] as const) {
      const legOf = (kind: ShapeLegKind, parentAgainst: boolean) => answerLegOf({ role, pathsRun: true, kind, parentAgainst });
      expect([legOf("POINT", false), legOf("POINT", true)], role).toEqual(["POINT", "POINT"]);
      for (const kind of ["REPLY", "DEFENCE"] as const) expect([legOf(kind, true), legOf(kind, false)], `${role} ${kind}`).toEqual(["REPLY", "THROUGH"]);
      expect([legOf("CROSS", false), legOf("CROSS", true)], role).toEqual([undefined, undefined]);
    }
  });

  it("a run without a role, or one that argues no paths: no leg is marked, whatever its kind", () => {
    for (const kind of KINDS) for (const parentAgainst of [true, false]) {
      expect(answerLegOf({ role: null, pathsRun: true, kind, parentAgainst }), kind).toBeUndefined();
      expect(answerLegOf({ role: "FIRST", pathsRun: false, kind, parentAgainst }), kind).toBeUndefined();
      expect(answerLegOf({ role: "DIG", pathsRun: false, kind, parentAgainst }), kind).toBeUndefined();
    }
  });
});

describe("judgesWantedOf: what the judges of a run read beside the question", () => {
  it("the wish of the run's words as it is; only on a debate that guides its lengths, since an unlengthed call that names it is refused; no wish is no field", () => {
    expect(judgesWantedOf({ wanted: "A full recipe." }, true)).toEqual({ wanted: "A full recipe." });
    for (const none of [judgesWantedOf({ wanted: "A full recipe." }, false), judgesWantedOf({ wanted: null }, true), judgesWantedOf({ wanted: null }, false)]) {
      expect(none).toEqual({});
      expect(none).not.toHaveProperty("wanted");
    }
  });

  it("the runner settles it once, from the words the debate began with, read once right after the role, and hands that one value to the review, the single panel and the grouped panel", () => {
    // The one reading that counts the record; the other names what this copy alone would have said, for the log.
    expect(RUNNER.split("runWords = runWordsOf({ own: answerRole, recorded: replayBook.recordedWords });")).toHaveLength(2);
    expect(RUNNER.split("runWordsOf(")).toHaveLength(3);
    expect(RUNNER.split(/\brunWords = /u)).toHaveLength(2);
    expect(RUNNER.indexOf("runWords = runWordsOf(")).toBeGreaterThan(RUNNER.indexOf("answerRole = await answerRoleOfRun({"));
    expect(RUNNER.indexOf("judgesWanted = judgesWantedOf(")).toBeGreaterThan(RUNNER.indexOf("runWords = runWordsOf("));
    expect(RUNNER.split("judgesWantedOf(")).toHaveLength(2);
    expect(RUNNER).toContain("judgesWanted = judgesWantedOf(runWords, lengthGuidance !== null);");
    expect(RUNNER.indexOf("judgesWanted = judgesWantedOf(")).toBeGreaterThan(RUNNER.indexOf("answerRole = await answerRoleOfRun({"));
    expect(RUNNER.split("...judgesWanted,")).toHaveLength(4);
    expect(sliceOf("member.judge.assess({", "statement:")).toContain("...judgesWanted,");
    expect(sliceOf(".judge.review({\n              runId: run.runId,", "statement:")).toContain("...judgesWanted,");
    expect(sliceOf("new PanelPathJudge(member.provider).assessPath({", "nodes,")).toContain("...judgesWanted,");
    // The catch-up review, a tool with no run to read a wish from, stays as it is.
    expect(sliceOf("attempt: (maxAttempts) => reviewer.review({", "statement:")).not.toContain("judgesWanted");
  });
});

describe("gapWantedOf: what the round that looks for missing paths reads beside the question", () => {
  it("a first debate's wish as it is; a dig that works for an answer never gives its own, and neither does a run without a role", () => {
    expect(gapWantedOf({ arguing: "ANSWER" }, { role: "FIRST", wanted: "A full recipe." })).toEqual({ wanted: "A full recipe." });
    expect(gapWantedOf({ arguing: "ANSWER" }, { role: "DIG", wanted: "A full recipe." })).toEqual({});
    expect(gapWantedOf({ arguing: "ANSWER" }, null)).toEqual({});
  });

  it("nothing in a first debate that began in other words: its gap round was asked in today's", () => {
    for (const arguing of ["STAGE_ONE", "PLAIN"] as const) expect(gapWantedOf({ arguing }, { role: "FIRST", wanted: "A full recipe." })).toEqual({});
  });

  it("the runner settles it once, where the role is read, and hands it to its one gap round", () => {
    expect(RUNNER.split("gapWantedOf(")).toHaveLength(2);
    expect(RUNNER).toContain("const gapWanted = gapWantedOf(runWords, answerRole);");
    expect(RUNNER.indexOf("const gapWanted = gapWantedOf(")).toBeGreaterThan(RUNNER.indexOf("answerRole = await answerRoleOfRun({"));
    expect(RUNNER.split("...gapWanted,")).toHaveLength(2);
    expect(sliceOf("asked = await mapRunPathGapRounds({", "caller: gapCaller });")).toContain("...gapWanted,");
  });
});

describe("the runner reads the flag once, from the stored lines, and hands it to every path call site", () => {
  it("one source of truth: false by default, set once right after the stored lines are read, from the run's own stored ask and lines", () => {
    expect(RUNNER.split("let resultDebate = false;")).toHaveLength(2);
    expect(RUNNER.split(/\bresultDebate = (?!false)/u)).toHaveLength(2);
    // It is the first debate's role and no other: a dig that works for the answer (Task 20) is never a result debate.
    expect(RUNNER).toContain("resultDebate = answerRole?.role === \"FIRST\";");
    expect(RUNNER.split("await answerRoleOfRun({")).toHaveLength(2);
    // A dig its owner keeps private has its wish looked up by the composition's own look, which is there only while such copies are offered.
    expect(RUNNER).toContain("publicAskedFor: () => publicDigWish(this.pool, run.runId, privateDigWish),");
    expect(RUNNER).toContain("const privateDigWish = settings.pathRewrite?.privateDigWish;");
    // The flawed guard (a dig is not always DIG_PICKS: one that names no pick is RUN_BUILT) is gone.
    expect(RUNNER).not.toContain("pathsShape.pathsSource !== \"DIG_PICKS\" && purposeLinesAskForResult(");
    // The flag is declared beside the stored lines, before the paths block: every closure below reads the one value.
    expect(RUNNER.indexOf("let resultDebate = false;")).toBeLessThan(RUNNER.indexOf("if (pathsShape !== null && shapeRun !== null) {"));
    expect(RUNNER.indexOf("let resultDebate = false;")).toBeGreaterThan(RUNNER.indexOf("let pathsPurposeLines: PurposeLines | null = null;"));
    // The helper reads only the stored answers' mark: lines without one (and a dig's none) are false.
    expect(purposeLinesAskForResult(null)).toBe(false);
    expect(purposeLinesAskForResult({ place: "Cluj" })).toBe(false);
  });

  it("the list writers (runBuiltMenu) and the paths' web step get the flag", () => {
    expect(sliceOf("const menu = await runBuiltMenu({", "});")).toContain("result: resultDebate });");
    const mode = sliceOf("pathsMode: Object.freeze({", "result: resultDebate\n        }),");
    // Task 20: the role and the wish, a dig's too, and neither on a run without one.
    expect(mode).toContain("...(answerRole === null ? {} : { role: answerRole.role, wanted: answerRole.wanted }),");
    // Task 23b: the web reading is over once an opening is on record, by the run's record and nothing else.
    expect(mode).toContain("...(openingOnRecord(replayBook.recordedWords) ? { argued: true as const } : {}),");
  });

  it("each path's opening is marked in a run that argues for an answer, in stage 1's words too; a leg of no path is never", () => {
    const root = sliceOf("const rootLegOf = (rootIndex: number): JudgeLeg => {", "const position = shapePositions?.[rootIndex];");
    expect(root).toContain("return legWithWebSources({ kind: \"path-root\", ...pathRootLegMaterial(path), readingLevel, ...(runWords.arguing !== \"PLAIN\" ? { result: true as const } : {}) },");
    expect(root).not.toContain("answerRole");
    expect(root).not.toContain("resultDebate");
  });

  it("an arguing leg is marked by answerLegOf over the run's words and role, its paths, the leg's kind and its parent's side; the path's first answer goes with a reply and a defence", () => {
    const argue = sliceOf("const argueLeg = async (", "callSiteKey: shapeLeg?.callSiteKey");
    expect(argue).toContain("const answerLeg = runWords.arguing !== \"ANSWER\" || shapeLeg === null || shapePlan === null ? undefined : answerLegOf({ role: answerRole?.role ?? \"DIG\", pathsRun: pathsRunPaths !== null,");
    expect(argue).toContain("parentAgainst: speaksAgainstAnswer(shapePlan, scrutinyLegs, leg.parentIndex) });");
    expect(argue).toContain("const pathAnswer = answerLeg === \"REPLY\" || answerLeg === \"THROUGH\" ? authoredNodes.get(leg.rootIndex)?.statement : undefined;");
    expect(argue).toContain("...(shapeLeg?.consideration != null ? { consideration: shapeLeg.consideration } : {}),");
    expect(argue).toContain("...(answerLeg === undefined ? {} : { answer: answerLeg, pathAnswer }) },");
    // `result` stays on the opening alone, but for a first debate that began in stage 1's words: a planned point of a path, as stage 1 marked it.
    expect(argue.split("result:")).toHaveLength(2);
    expect(argue).toContain("...(runWords.arguing === \"STAGE_ONE\" && pathsRunPaths !== null && shapeLeg?.kind === \"POINT\" ? { result: true as const } : {}),");
    // The cross-replies go to their own leg before this one is built: they never read the mark.
    expect(argue.indexOf("if (shapeLeg?.kind === \"CROSS\") return argueShapeCross(shapeLeg, stage);")).toBeLessThan(argue.indexOf("answerLegOf("));
    expect(RUNNER.split("answerLegOf(")).toHaveLength(2);
  });

  it("each path's answer so far gets the flag", () => {
    expect(sliceOf("const pathOutcomesBase: Omit<PathOutcomesJob, \"paths\"> | null", "});")).toContain("result: resultDebate\n    });");
  });

  it("the flag reaches exactly these three sites and its one assignment", () => {
    // Five since Task 35a (the end game reads `writesEndGameOf`): declaration, assignment, menu, web step and answer so far.
    expect(RUNNER.match(/\bresultDebate\b/gu)).toHaveLength(5);
    // The plan and the end game ask one value whether the run writes an answer, so no round is held in a run that writes none.
    expect(RUNNER.split("writesEndGameOf(")).toHaveLength(2);
    expect(RUNNER).toContain("const writesEndGame = writesEndGameOf({ role: answerRole?.role ?? null, attackers: pathsShape?.endGameAttackers, lines: pathsPurposeLines });");
    expect(RUNNER.split("leftoverPlacesOf({ writesEndGame: writesEndGame !== null, holdsRounds,")).toHaveLength(2);
    expect(RUNNER).toContain("        if (writesEndGame !== null) {\n          const began = await settings.pathResults!.readEndGameTurn(run.runId);");
  });
});

describe("a dig never becomes a result debate (review of Task 5): the run's own stored ask says it is a dig", () => {
  const RESULT_LINES = { answers: [{ question: "What should it give you?", answer: "A recipe", result: true }] } as unknown as PurposeLines;
  const PLAIN_LINES = { place: "Cluj" } as unknown as PurposeLines;
  const START_ASK = Object.freeze({ decision_scope: "personal", critic_unavailable_cap: { applied: false } });
  const DIG_ASK = Object.freeze({ ...START_ASK, ...digAskContractMember({ parent: { parent_run_id: "11111111-1111-4111-8111-111111111111" } as never }) });

  it("the API marks every dig's ask contract, a private dig's (parent) and a public one's (public_parent); a new question has no mark", () => {
    expect(digAskContractMember({ parent: { parent_run_id: "11111111-1111-4111-8111-111111111111" } as never })).toEqual({ [DIG_RUN_ASK_CONTRACT_MEMBER]: true });
    expect(digAskContractMember({ public_parent: { public_ref: "22222222-2222-4222-8222-222222222222" } as never })).toEqual({ [DIG_RUN_ASK_CONTRACT_MEMBER]: true });
    expect(digAskContractMember({})).toEqual({});
    expect(DIG_RUN_ASK_CONTRACT_MEMBER).toBe("dig_run");
    // Both ways submit writes a run (the direct path and the room) spread the mark beside the carry-on member.
    // (Task 28b: each keeps it a moment first, since the mark for its own examples reads it.)
    expect(API.split(" = digAskContractMember(")).toHaveLength(3);
    expect(API).toContain("const digMember = digAskContractMember(ask, { rootHasEndGame: admitted?.rootResult === true, onPage: admitted?.onPage === true, policy: shapePolicy, openPoint: admitted?.openPoint });");
    expect(API).toContain("const digMember = digAskContractMember(runAsk, { rootHasEndGame: rootResult === true, onPage: onPage === true, policy: settings.debateShapePolicy ?? null, openPoint });");
    expect(API).toContain("...digMember,\n            ...ownExamplesAskContractMember(envelopeBasis, \"dig_end_game\" in digMember)\n          },");
    expect(API).toContain("...digMember,\n              ...ownExamplesAskContractMember(evaluated.envelopeBasis, \"dig_end_game\" in digMember)\n            },");
  });

  it("a dig of a debate with an end game is marked for it too, only while the version it starts under writes end games", () => {
    const dig = { parent: { parent_run_id: "11111111-1111-4111-8111-111111111111" } as never };
    const publicDig = { public_parent: { public_ref: "22222222-2222-4222-8222-222222222222" } as never };
    const ON: DebateShapePolicy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues(), endGameAttackers: END_GAME_ATTACKERS_START };
    const today = { dig_run: true };
    for (const one of [dig, publicDig]) {
      // Whether it goes on a page is the route's word, never the ask's form: the author's own map names a private parent for a public page.
      for (const onPage of [true, false]) {
        expect(digAskContractMember(one, { rootHasEndGame: true, onPage, policy: ON })).toEqual({ ...today, dig_end_game: { version: null, ref: null }, dig_on_page: onPage });
      }
      // A judgement debate's dig, one of a debate that fell back on the ordinary answer, or a read that failed: no end game is known.
      expect(digAskContractMember(one, { rootHasEndGame: false, onPage: true, policy: ON })).toEqual(today);
      // The owner's switch off, a version from before end games, and no version's policy at all.
      for (const policy of [{ ...ON, endGame: false } as DebateShapePolicy, debateShapePolicyStartValues(), null]) {
        expect(digAskContractMember(one, { rootHasEndGame: true, onPage: true, policy })).toEqual(today);
      }
    }
    expect(digAskContractMember({}, { rootHasEndGame: true, onPage: true, policy: ON })).toEqual({});
  });

  it("a re-admitted dig keeps its mark; a re-admitted first debate gets none", () => {
    const planOf = (askContract: Readonly<Record<string, unknown>>) => ({ kind: "READMIT", stored: { askContract },
      ask: { decision_scope: "personal", steering_presets: [], steering_annotations: [] },
      evaluation: { envelopeBasis: {}, criticUnavailableCap: { applied: false } } }) as unknown as Extract<ReadmissionPlan, { kind: "READMIT" }>;
    expect(readmittedAskContract(planOf(DIG_ASK))).toMatchObject({ dig_run: true });
    expect(readmittedAskContract(planOf(START_ASK))).not.toHaveProperty("dig_run");
    expect(readmittedAskContract(planOf({ ...START_ASK, dig_run: "yes" }))).not.toHaveProperty("dig_run");
  });

  it("the mark is read only when exactly true", () => {
    expect(digRunOfAskContract(DIG_ASK)).toBe(true);
    expect(digRunOfAskContract(START_ASK)).toBe(false);
    expect(digRunOfAskContract({ dig_run: "true" })).toBe(false);
    expect(digRunOfAskContract(null)).toBe(false);
  });

  it("a dig that names no pick (RUN_BUILT) whose copied lines ask for a result: today's wording", () => {
    expect(resultDebateOf({ pathsSource: "RUN_BUILT", askContract: DIG_ASK, lines: RESULT_LINES, receiptResult: true })).toBe(false);
  });

  it("a dig of picks (DIG_PICKS): today's wording, with or without its mark", () => {
    expect(resultDebateOf({ pathsSource: "DIG_PICKS", askContract: DIG_ASK, lines: RESULT_LINES, receiptResult: true })).toBe(false);
    expect(resultDebateOf({ pathsSource: "DIG_PICKS", askContract: START_ASK, lines: RESULT_LINES, receiptResult: true })).toBe(false);
  });

  it("a start-step path debate whose lines ask for a result takes the result wording; without such lines, or without a stored ask, it does not", () => {
    expect(resultDebateOf({ pathsSource: "MENU", askContract: START_ASK, lines: RESULT_LINES, receiptResult: true })).toBe(true);
    expect(resultDebateOf({ pathsSource: "RUN_BUILT", askContract: START_ASK, lines: RESULT_LINES, receiptResult: true })).toBe(true);
    expect(resultDebateOf({ pathsSource: "MENU", askContract: START_ASK, lines: PLAIN_LINES, receiptResult: true })).toBe(false);
    expect(resultDebateOf({ pathsSource: "MENU", askContract: START_ASK, lines: null, receiptResult: true })).toBe(false);
    expect(resultDebateOf({ pathsSource: "MENU", askContract: null, lines: RESULT_LINES, receiptResult: true })).toBe(false);
    // A run whose receipt holds no end game (a version that writes none) is not one, whatever its lines ask.
    expect(resultDebateOf({ pathsSource: "MENU", askContract: START_ASK, lines: RESULT_LINES, receiptResult: false })).toBe(false);
  });

  it("a dig's stored ask that cannot be read never stops it, and it has no role; a first debate's is that run's own failure, as before", async () => {
    let reads = 0;
    const throwing = async (): Promise<never> => { reads += 1; throw new Error("test: the stored ask cannot be read"); };
    const roleOf = (input: Pick<Parameters<typeof answerRoleOfRun>[0], "pathsSource" | "readAskContract" | "receiptResult">) => answerRoleOfRun({ ...input, lines: RESULT_LINES,
      publicAskedFor: async () => "NOT_JOINED_YET", wait: async () => undefined, startedAt: 0, now: () => 0, log: () => undefined });
    expect(await roleOf({ pathsSource: "DIG_PICKS", readAskContract: throwing, receiptResult: true })).toBeNull();
    expect(await roleOf({ pathsSource: "MENU", readAskContract: throwing, receiptResult: false })).toBeNull();
    // Any run reads it once, and takes what it says; a read that answers nothing is no ask.
    const saying = (ask: unknown) => async () => { reads += 1; return ask; };
    expect(await roleOf({ pathsSource: "MENU", readAskContract: saying(START_ASK), receiptResult: true })).toMatchObject({ role: "FIRST" });
    expect(await roleOf({ pathsSource: "RUN_BUILT", readAskContract: saying(DIG_ASK), receiptResult: true })).toBeNull();
    expect(await roleOf({ pathsSource: "MENU", readAskContract: saying(null), receiptResult: true })).toBeNull();
    expect(reads).toBe(5);
    // Such a read failing on a first debate whose receipt holds an end game is that run's own failure.
    await expect(roleOf({ pathsSource: "MENU", readAskContract: throwing, receiptResult: true })).rejects.toThrow("test: the stored ask");
  });

  it("the runner reads \"the receipt holds an end game\" from the receipt's shape: its `end_game_attackers` is there, Free's 0 included", () => {
    expect(RUNNER.split("receiptResult: pathsShape.endGameAttackers !== undefined")).toHaveLength(2);
  });

  it("a copy that resumes reads the same stored ask and lines, so it gets the same value", () => {
    for (const [pathsSource, askContract] of [["RUN_BUILT", DIG_ASK], ["DIG_PICKS", DIG_ASK], ["MENU", START_ASK], ["RUN_BUILT", START_ASK]] as const) {
      const first = resultDebateOf({ pathsSource, askContract, lines: RESULT_LINES, receiptResult: true });
      const resumed = resultDebateOf({ pathsSource, askContract: structuredClone(askContract), lines: structuredClone(RESULT_LINES), receiptResult: true });
      expect(resumed, `${pathsSource} ${String(askContract === DIG_ASK)}`).toBe(first);
    }
  });
});

describe("the seal: the result contracts are one block near the end of the engine seal, in the plan's order", () => {
  it("start list, the 20 legs, the web three, the outcome pair, contiguous, just before the end game's twelve and stage 2's forty-three (the last block)", () => {
    const block = [...START_LIST_RESULT_SEALED_CONTRACTS, ...RESULT_LEG_SEALED_CONTRACTS, ...WEB_RESULT_SEALED_CONTRACTS,
      ...PATH_OUTCOME_RESULT_SEALED_CONTRACTS];
    expect(block).toHaveLength(26);
    // The end game's twelve (stage 1) are sealed after this block, then stage 2's forty-three, last.
    const stageTwo = 43;
    const tail = END_GAME_SEALED_CONTRACTS.length + stageTwo;
    expect(tail).toBe(55);
    expect(engineSealedContracts().slice(-block.length - tail, -tail)).toEqual(block);
    expect(engineSealedContracts().slice(-tail, -stageTwo)).toEqual(END_GAME_SEALED_CONTRACTS);
    expect(ENGINE_SEALED_CONTRACT_IDS.slice(-block.length - tail, -tail)).toEqual(block.map((contract) => contract.contractId));
    expect(ENGINE_SEALED_CONTRACT_IDS.at(-block.length - tail)).toBe("start.list.result.v1");
    expect(ENGINE_SEALED_CONTRACT_IDS.at(-tail - 1)).toBe("path.outcome-check.result.v1");
    // Each sealed once.
    expect(new Set(ENGINE_SEALED_CONTRACT_IDS).size).toBe(ENGINE_SEALED_CONTRACT_IDS.length);
  });
});

/**
 * The end game, stage 2, Task 28b: a run whose paths read their own examples says so in its stored ask, `own_examples`, written at Start by one
 * function from the run's own receipt; the runner reads it by name. A run stored before the member existed reads as one that does not.
 */
describe("the end game, stage 2, Task 28b: the stored ask says that a run's paths read their own examples", () => {
  const POLICY: DebateShapePolicy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues(), endGameAttackers: END_GAME_ATTACKERS_START };
  const TERMS = { judgeMaxAttempts: 3, organMaxAttempts: 3, maxRecompose: 1, maxCooldownHoldsPerRun: 1, finalRetryAttempts: 1, branchingFactor: 2,
    compositionSegmentCap: 4, fixedOrgansPerComposition: 6, reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, maxDepth: 5 } as const;
  const receipt = (over: Readonly<{ plan?: "free" | "plus"; thing?: boolean; web?: null }> = {}) => computeStructuralCeilingBasis({
    ...TERMS, panelSize: 3, depth: 1, backupSequencesProvisioned: 0,
    shapeV2: resolveDebateShapeV2(POLICY, over.plan ?? "plus", { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard", paths: 3, pathsSource: "MENU",
      result: over.thing ?? true }, 3),
    ...(over.web === null ? {} : { web: webSitesOf({ kind: "PATHS", depth: "QUICK", paths: 3, origin: "START" }) }) });
  const MARK = { own_examples: true };

  it("written from the receipt: a path debate with a web part and an end game, or a dig marked for its debate's answer", () => {
    expect(OWN_EXAMPLES_ASK_CONTRACT_MEMBER).toBe("own_examples");
    expect(ownExamplesAskContractMember(receipt(), false)).toEqual({ [OWN_EXAMPLES_ASK_CONTRACT_MEMBER]: true });
    expect(ownExamplesAskContractMember(receipt({ thing: false }), true)).toEqual(MARK);
    // A judgement debate (and a dig without its mark), no web part, and receipts of the older kinds have none.
    expect(ownExamplesAskContractMember(receipt({ thing: false }), false)).toEqual({});
    expect(ownExamplesAskContractMember(receipt({ web: null }), false)).toEqual({});
    expect(ownExamplesAskContractMember(receipt({ web: null, thing: false }), true)).toEqual({});
    expect(ownExamplesAskContractMember(receipt({ plan: "free", web: null }), false)).toEqual({});
    for (const other of [{}, { web: null }, { web: { kind: "START" } }, { web: { kind: "DIG" } }]) expect(ownExamplesAskContractMember(other, true)).toEqual({});
    expect(ownExamplesAskContractMember({ web: { kind: "PATHS" }, shape: { end_game_attackers: 2 } }, false)).toEqual({});
  });

  it("read only when exactly true; an ask stored before the member existed reads as not", () => {
    expect(readsOwnExamplesOf(MARK)).toBe(true);
    for (const other of [{}, { own_examples: "true" }, { own_examples: 1 }, { own_examples: false }, null, undefined, "own_examples"]) {
      expect(readsOwnExamplesOf(other), JSON.stringify(other)).toBe(false);
    }
  });

  it("a re-admitted first debate has it anew from its new receipt; a dig keeps what it was stored with", () => {
    const planOf = (askContract: Readonly<Record<string, unknown>>, envelopeBasis: Readonly<Record<string, unknown>>) => ({ kind: "READMIT", stored: { askContract },
      ask: { decision_scope: "personal", steering_presets: [], steering_annotations: [] },
      evaluation: { envelopeBasis, criticUnavailableCap: { applied: false } } }) as unknown as Extract<ReadmissionPlan, { kind: "READMIT" }>;
    const ask = { decision_scope: "personal" };
    // A first debate: whatever its stored ask said, the new receipt decides.
    for (const stored of [ask, { ...ask, own_examples: true }]) {
      expect(readmittedAskContract(planOf(stored, receipt()))).toMatchObject(MARK);
      expect(readmittedAskContract(planOf(stored, receipt({ thing: false })))).not.toHaveProperty("own_examples");
      expect(readmittedAskContract(planOf(stored, receipt({ web: null })))).not.toHaveProperty("own_examples");
    }
    const dig = { ...ask, dig_run: true, dig_end_game: { version: null, ref: null }, dig_on_page: true };
    expect(readmittedAskContract(planOf({ ...dig, own_examples: true }, receipt({ thing: false })))).toMatchObject({ dig_run: true, own_examples: true });
    // A dig that waited from before this release: it is not given what it was not priced for.
    expect(readmittedAskContract(planOf(dig, receipt({ thing: false })))).not.toHaveProperty("own_examples");
  });

  it("the runner reads it once, from the stored ask its role is read from, and keeps the web step's room by it", () => {
    expect(RUNNER.split("readsOwnExamplesOf(")).toHaveLength(2);
    expect(RUNNER).toContain("digKeepRoomMicros: rootZeroRoomMicros(true, webRootSourcesRoomBytes(ownExamples)), abandon: keepAliveStop,");
    // The older map-opened run is never a path debate, so it never has the mark and keeps today's room.
    expect(RUNNER.split("digKeepRoomMicros: rootZeroRoomMicros(true, WEB_DIG_ROOT_SOURCES_MAX_BYTES)")).toHaveLength(2);
  });
});

/**
 * The end game, stage 2, Task 35a: a first debate that writes an answer keeps half of its extra rounds for what is left open. Its stored ask says
 * so, `held_rounds`, written at Start from the run's own receipt; a run stored without it argues every round.
 */
describe("the end game, stage 2, Task 35a: the stored ask says that half of the extra rounds wait", () => {
  const POLICY: DebateShapePolicy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues(), endGameAttackers: END_GAME_ATTACKERS_START };
  const TERMS = { judgeMaxAttempts: 3, organMaxAttempts: 3, maxRecompose: 1, maxCooldownHoldsPerRun: 1, finalRetryAttempts: 1, branchingFactor: 2,
    compositionSegmentCap: 4, fixedOrgansPerComposition: 6, reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, maxDepth: 5 } as const;
  const receipt = (over: Readonly<{ plan?: "free" | "plus"; thing?: boolean; scrutiny?: "standard" | "deep" | "exhaustive"; policy?: DebateShapePolicy; models?: number; oneCompany?: true }> = {}) => {
    const plan = over.plan ?? "plus";
    const models = over.models ?? 3;
    return computeStructuralCeilingBasis({ ...TERMS, panelSize: models, depth: plan === "free" ? 1 : 2, backupSequencesProvisioned: 0,
      ...(over.oneCompany === true ? { oneCompany: true as const } : {}),
      shapeV2: resolveDebateShapeV2(over.policy ?? POLICY, plan, { depthMode: "adaptive", scrutiny: over.scrutiny ?? (plan === "free" ? "standard" : "deep"), answerLength: "standard",
        paths: 3, pathsSource: "MENU", result: over.thing ?? true }, over.oneCompany === true ? 1 : models, over.oneCompany === true) });
  };
  const START = { shape: { paths: 3, pathsSource: "MENU" }, verified: null, purposeLines: null, carryOnToReport: false, parentRunId: null } as unknown as AskStart;
  const DIG_START: AskStart = { ...START, parentRunId: "11111111-1111-4111-8111-111111111111" };
  const { endGameAttackers: _off, ...POLICY_OFF } = POLICY;
  const MARK = { held_rounds: true };

  it("written at Start for a thorough first debate whose receipt holds an end game", () => {
    expect(HELD_ROUNDS_ASK_CONTRACT_MEMBER).toBe("held_rounds");
    for (const scrutiny of ["deep", "exhaustive"] as const) expect(startAskContractMember(START, receipt({ scrutiny }))).toEqual({ [HELD_ROUNDS_ASK_CONTRACT_MEMBER]: true });
    expect(startAskContractMember({ ...START, carryOnToReport: true }, receipt())).toEqual({ carry_on_to_report: true, ...MARK });
  });

  it("not for a judgement, a dig, a version that writes no end game, or an older receipt", () => {
    for (const [name, start, basis] of [["a judgement", START, receipt({ thing: false })], ["a dig", DIG_START, receipt({ thing: false })], ["a dig, whatever its receipt says", DIG_START, receipt()],
      ["the switch off", START, receipt({ policy: POLICY_OFF })], ["no receipt of paths", START, {}], ["no start", null, receipt()]] as const) {
      expect(startAskContractMember(start, basis), name).toEqual({});
    }
  });

  it("not where there is no extra round to hold: Free, and a quick look on a paid plan", () => {
    expect(startAskContractMember(START, receipt({ plan: "free" }))).toEqual({});
    expect(startAskContractMember(START, receipt({ scrutiny: "standard" }))).toEqual({});
  });

  it("not with one model alone, since nobody else could argue what is left open; two models of one company are enough", () => {
    expect(startAskContractMember(START, receipt({ models: 1, oneCompany: true }))).toEqual({});
    expect(startAskContractMember(START, receipt({ models: 2, oneCompany: true }))).toEqual(MARK);
    expect(startAskContractMember(START, receipt({ models: 2 }))).toEqual(MARK);
  });

  it("read only when exactly true; an ask stored before the member existed holds nothing", () => {
    expect(holdsRoundsOf(MARK)).toBe(true);
    for (const other of [{}, { held_rounds: "true" }, { held_rounds: 1 }, { held_rounds: false }, null, undefined, "held_rounds"]) {
      expect(holdsRoundsOf(other), JSON.stringify(other)).toBe(false);
    }
  });

  it("a waiting debate taken on again has it anew from its new receipt, and loses it when the settings write no end game; a dig never gets it", () => {
    const planOf = (askContract: Readonly<Record<string, unknown>>, envelopeBasis: Readonly<Record<string, unknown>>) => ({ kind: "READMIT", stored: { askContract },
      ask: { decision_scope: "personal", steering_presets: [], steering_annotations: [] },
      evaluation: { envelopeBasis, criticUnavailableCap: { applied: false } } }) as unknown as Extract<ReadmissionPlan, { kind: "READMIT" }>;
    const ask = { decision_scope: "personal" };
    for (const stored of [ask, { ...ask, held_rounds: true }]) {
      expect(readmittedAskContract(planOf(stored, receipt()))).toMatchObject(MARK);
      for (const basis of [receipt({ policy: POLICY_OFF }), receipt({ thing: false }), receipt({ scrutiny: "standard" }), receipt({ models: 1, oneCompany: true }), {}]) {
        expect(readmittedAskContract(planOf(stored, basis))).not.toHaveProperty("held_rounds");
      }
    }
    expect(readmittedAskContract(planOf({ ...ask, dig_run: true, held_rounds: true }, receipt()))).not.toHaveProperty("held_rounds");
  });

  it("the runner reads it once, from the stored ask its role is read from", () => {
    expect(RUNNER.split("holdsRoundsOf(")).toHaveLength(2);
    expect(RUNNER).toContain("          ownExamples = readsOwnExamplesOf(askContract);\n          holdsRounds = holdsRoundsOf(askContract);\n          return askContract;");
  });

  it("writesEndGameOf: a first debate whose receipt holds an end game and whose lines name a thing; Free's 0 attackers count, no other run does", () => {
    const answer = { question: "What do you want to get?", answer: "A recipe", result: true, brief: "A full panettone recipe" };
    const lines = { answers: [answer] } as unknown as PurposeLines;
    expect(writesEndGameOf({ role: "FIRST", attackers: 2, lines })).toEqual({ brief: "A full panettone recipe", askedFor: "A recipe", attackers: 2 });
    expect(writesEndGameOf({ role: "FIRST", attackers: 0, lines })).toMatchObject({ attackers: 0 });
    for (const other of [{ role: "FIRST", attackers: undefined, lines }, { role: "DIG", attackers: 2, lines }, { role: null, attackers: 2, lines }, { role: "FIRST", attackers: 2, lines: null },
      { role: "FIRST", attackers: 2, lines: { answers: [{ ...answer, result: undefined }] } as unknown as PurposeLines }] as const) expect(writesEndGameOf(other)).toBeNull();
  });

  it("leftoverPlacesOf: half of the rounds, rounded up, wait, each a place for one leftover; nothing waits without an answer to write or without the mark", () => {
    const held = { writesEndGame: true, holdsRounds: true };
    expect(leftoverPlacesOf({ ...held, rounds: 2, points: 6 })).toEqual({ rounds: 1, places: 6 });
    expect(leftoverPlacesOf({ ...held, rounds: 3, points: 15 })).toEqual({ rounds: 1, places: 30 });
    expect(leftoverPlacesOf({ ...held, rounds: 1, points: 6 })).toEqual({ rounds: 0, places: 6 });
    expect(leftoverPlacesOf({ ...held, rounds: 0, points: 0 })).toEqual({ rounds: 0, places: 0 });
    expect(leftoverPlacesOf({ ...held, writesEndGame: false, rounds: 2, points: 6 })).toEqual({ rounds: 2, places: 0 });
    expect(leftoverPlacesOf({ ...held, holdsRounds: false, rounds: 2, points: 6 })).toEqual({ rounds: 2, places: 0 });
  });
});
