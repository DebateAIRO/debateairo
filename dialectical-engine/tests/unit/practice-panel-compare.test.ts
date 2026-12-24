// The comparison of grouped panel scoring (one call per scoring model per path) with today's (one call per argument), on a saved
// debate's transcript: what is read from it, how the grouped calls and their fallback are asked (here through the scripted dry
// gates: no AI, nothing spent), and what the report measures. The transcript is only read. Made-up debate, models and grades.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PANEL_ANSWER_PROMPT_CONTRACT, PANEL_LENGTH_PROMPT_CONTRACT, type JudgeAssessment } from "@debateai/judgement";
import { LENGTH_GUIDANCE_START, lengthGuidanceField, withQuestionLanguageField } from "@debateai/kernel";
import { buildFramedPrompt, readPromptFrame, type PromptPacket } from "@debateai/providers";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import { engineSettingsOf } from "@debateai/register";
import { practiceRunnerPolicy } from "../../tools/preview-practice/practice-formats.js";
import { PracticeGateObserver } from "../../tools/preview-practice/practice-gate-observer.js";
import { openingsDryConfig, openingsDryPacket, openingsDryTargets } from "../../tools/preview-practice/practice-openings-dry.js";
import {
  orderFlips, panelCompareRootOf, practicePanelCompareDryPorts, practicePanelCompareGroups, practicePanelComparePlan, practicePanelCompareScoring,
  practicePanelCompareSummary, rankCorrelation, runPracticePanelCompareMode, type PanelCompareCost, type PanelCompareScore
} from "../../tools/preview-practice/practice-panel-compare.js";
import { parsePracticeEnginePolicyText } from "../../tools/preview-practice/practice-engine.js";
import { PRACTICE_RESCORE_START_POLICY_FILE } from "../../tools/preview-practice/practice-rescore.js";
import { buildPracticeTranscript } from "../../tools/preview-practice/practice-transcript.js";
import { runPractice } from "../../tools/preview-practice/practice.js";

const RUN_ID = "22222222-2222-4222-8222-222222222222";
const Q = "Should the town build a second pier before next summer?";
const EN = { code: "en", name: "English" };
const config = openingsDryConfig();
const targets = openingsDryTargets(config);
const MODEL_A = targets[0]!;
const MODEL_B = targets[1]!;
const START_TEXT = readFileSync(PRACTICE_RESCORE_START_POLICY_FILE, "utf8");
const SCORING = engineSettingsOf(parsePracticeEnginePolicyText(START_TEXT), { makers: 5, mapOpening: false }).scoring;

const assessment = (grade: number): JudgeAssessment => ({
  steelman: { summary: "Fair.", fidelity: grade }, critic: { summary: "A counter.", counterargumentStrength: 1 - grade, basis: "PLAUSIBLE_COUNTER" },
  evidence: { quality: grade, relevance: grade }, context: { fit: grade, ambiguityFlags: [] }, fallacy: { severity: 1 - grade, fatalFlags: [] }
});
const packetOf = (statement: string, wanted?: string): PromptPacket => buildFramedPrompt({ contract: wanted === undefined ? PANEL_LENGTH_PROMPT_CONTRACT : PANEL_ANSWER_PROMPT_CONTRACT,
  material: withQuestionLanguageField([{ name: "question_line", content: Q }, ...(wanted === undefined ? [] : [{ name: "wanted", content: wanted }]),
    { name: "statement", content: statement },
    lengthGuidanceField(60, "en", LENGTH_GUIDANCE_START.charactersPerWord)], EN) }).packet;

let sequence = 0;
/** One recorded panel call: its original try, and (when `patched`) a patch reply accepted after it. */
function panelAttempts(key: string, target: typeof MODEL_A, statement: string, grade: number, patched = false, wanted?: string) {
  const packet = packetOf(statement, wanted);
  const base = { callSiteKey: `PANEL:${key}:${target.providerRef}`, providerRef: target.providerRef, model: target.model, maker: target.maker,
    metadata: { token_ceiling: 2048 }, guidedWords: 60, usage: { inputTokens: 900, outputTokens: 200, reasoningTokens: null, answerTokens: null,
      cachedInputTokens: null, recorded: null } };
  const prompt = { fingerprint: canonicalPromptFingerprint(packet.messages), messages: packet.messages, text: null };
  const reply = (content: string) => ({ content, vendorBody: null, vendorUsage: null });
  const parse = (status: string) => ({ status, errorCode: null, errorDetail: null, issues: [], jsonRepair: null, jsonRepairs: [], failureClass: null,
    finishReason: "stop" });
  const first = { ...base, sequence: ++sequence, outcome: patched ? "SCHEMA_FAILED" : "OK", replyForm: "ORIGINAL", prompt,
    parse: parse(patched ? "SCHEMA_FAILED" : "PARSED"), reply: reply(JSON.stringify(assessment(grade))) };
  return patched ? [first, { ...base, sequence: ++sequence, outcome: "OK", replyForm: "PATCH", prompt: null, parse: parse("PARSED"),
    reply: reply("{}") }] : [first];
}
const STATEMENTS = {
  root0: "A second pier pays for itself within ten years.",
  critic0: "The harbour earns too little to repay the loan.",
  defender0: "Ferry traffic doubled, so a second berth is needed.",
  root1: "Repairing the old pier is cheaper and enough.",
  critic1: "Winter storms closed the old pier for six weeks."
};
/** Two paths: b1 (its root and two replies), b2 (its root and one reply), each argument scored by both models (grades made up). */
function transcript(extra: readonly unknown[] = []) {
  sequence = 0;
  const attempts = [
    ...panelAttempts("root", MODEL_A, STATEMENTS.root0, 0.7), ...panelAttempts("root", MODEL_B, STATEMENTS.root0, 0.6),
    ...panelAttempts("JUDGE:critic:root0:r1:p0", MODEL_A, STATEMENTS.critic0, 0.4),
    ...panelAttempts("JUDGE:critic:root0:r1:p0", MODEL_B, STATEMENTS.critic0, 0.5),
    ...panelAttempts("JUDGE:defender:root0:r1:p0", MODEL_A, STATEMENTS.defender0, 0.8),
    ...panelAttempts("JUDGE:root:1", MODEL_A, STATEMENTS.root1, 0.3),
    ...panelAttempts("JUDGE:critic:root1:r1:p1", MODEL_A, STATEMENTS.critic1, 0.9),
    ...extra
  ];
  return buildPracticeTranscript({ run: { runId: RUN_ID } as never, attempts: attempts as never, answer: null, inspection: null, story: null,
    unavailable: [] });
}

const made: string[] = [];
const folder = (): string => {
  const path = mkdtempSync(join(tmpdir(), "panel-compare-"));
  made.push(path);
  return path;
};
afterEach(() => { for (const path of made.splice(0)) rmSync(path, { recursive: true, force: true }); });

describe("what a saved debate gives the comparison", () => {
  it("each recorded panel call is one argument scored by one model; the argument's path is its root's", () => {
    const plan = practicePanelComparePlan("q1", transcript());
    expect(plan.runId).toBe(RUN_ID);
    expect(plan.skipped).toEqual([]);
    expect(plan.arguments.map((argument) => [argument.key, argument.pathRef, argument.graders.map((grader) => grader.model)])).toEqual([
      ["root", "b1", [MODEL_A.model, MODEL_B.model]],
      ["JUDGE:critic:root0:r1:p0", "b1", [MODEL_A.model, MODEL_B.model]],
      ["JUDGE:defender:root0:r1:p0", "b1", [MODEL_A.model]],
      ["JUDGE:root:1", "b2", [MODEL_A.model]],
      ["JUDGE:critic:root1:r1:p1", "b2", [MODEL_A.model]]
    ]);
    const root = plan.arguments[0]!;
    expect(root).toMatchObject({ statement: STATEMENTS.root0, questionLine: Q, questionLanguage: EN, citedExtract: null });
    expect(root.lengthText).toBe(readPromptFrame(packetOf("x")).fields.find((field) => field.name === "length")!.content);
    expect(root.graders[0]).toMatchObject({ tries: 1, inputTokens: 900, outputTokens: 200, tokenCeiling: 2048, assessment: assessment(0.7) });
    expect(practicePanelCompareGroups(plan).map((group) => [group.pathRef, group.model, group.keys.length]))
      .toEqual([["b1", MODEL_A.model, 3], ["b1", MODEL_B.model, 2], ["b2", MODEL_A.model, 2]]);
  });

  it("leaves out, with a code, a reply that is not whole, a cross-reply, and a prompt that no longer matches its fingerprint", () => {
    const tampered = panelAttempts("JUDGE:critic:root0:r1:p2", MODEL_B, "Tampered.", 0.5).map((one) => ({ ...one,
      prompt: { ...one.prompt, fingerprint: "0".repeat(64) } }));
    const plan = practicePanelComparePlan("q1", transcript([
      ...panelAttempts("JUDGE:critic:root1:r1:p9", MODEL_B, "Patched.", 0.5, true),
      ...panelAttempts("JUDGE:cross-root:0->1", MODEL_B, "A cross reply.", 0.5),
      ...tampered
    ]));
    expect(plan.skipped.map((entry) => entry.code).sort()).toEqual(["PRACTICE_PANEL_COMPARE_CROSS_REPLY", "PRACTICE_PANEL_COMPARE_PROMPT_UNREADABLE",
      "PRACTICE_PANEL_COMPARE_REPLY_NOT_WHOLE"]);
    expect(plan.arguments).toHaveLength(5);
  });

  it("names each argument's root from its call-site key", () => {
    expect(["root", "JUDGE", "JUDGE:root:secondary", "JUDGE:root:4", "JUDGE:defender:root3:r2:p11", "JUDGE:cross-root:0->1"].map(panelCompareRootOf))
      .toEqual([0, 0, 1, 4, 3, null]);
  });
});

describe("what the comparison measures", () => {
  it("rank correlation and order flips", () => {
    expect(rankCorrelation([0.1, 0.5, 0.9], [0.2, 0.6, 0.8])).toBeCloseTo(1);
    expect(rankCorrelation([0.1, 0.5, 0.9], [0.9, 0.5, 0.1])).toBeCloseTo(-1);
    expect(rankCorrelation([0.5], [0.5])).toBeNull();
    expect(orderFlips([0.1, 0.5, 0.9], [0.2, 0.6, 0.8])).toBe(0);
    expect(orderFlips([0.1, 0.5, 0.9], [0.6, 0.5, 0.8])).toBe(1);
  });

  it("the mean absolute difference, threshold crossings by each argument's median, a path's strongest argument, and the costs", () => {
    const score = (key: string, maker: string, perArgument: number, perPath: number | null, via: PanelCompareScore["via"] = "PATH"): PanelCompareScore =>
      ({ debate: "q1", pathRef: "b1", key, maker, model: maker, perArgument, perPath, via });
    const scores = [score("a", "M1", 0.30, 0.40), score("a", "M2", 0.32, 0.38), score("b", "M1", 0.60, 0.36), score("b", "M2", 0.70, 0.30, "SINGLE"),
      score("c", "M1", 0.50, null, "NONE")];
    const cost: PanelCompareCost = { debate: "q1", pathRef: "b1", maker: "M1", arguments: 3,
      perArgument: { calls: 3, tries: 4, inputTokens: 2700, outputTokens: 600 }, perPath: { groupCalls: 1, fallbackCalls: 1, tries: 2, inputTokens: 1500,
        outputTokens: 700 }, failedCode: null };
    const summary = practicePanelCompareSummary(scores, [cost], 0.35);
    expect(summary).toMatchObject({ pairs: 5, compared: 4, viaPath: 3, viaFallback: 1, notScored: 1, argumentsCompared: 2, paths: 1 });
    expect(summary.meanAbsoluteDifference).toBeCloseTo((0.1 + 0.06 + 0.24 + 0.4) / 4);
    // Argument a: median 0.31 → 0.39 crosses 0.35; b: 0.65 → 0.33 crosses it too. The strongest moves from b to a: they swap.
    expect(summary.thresholdCrossings).toBe(2);
    expect(summary.pathTopChanges).toBe(1);
    expect(summary.pathOrderFlips).toBe(1);
    expect(summary.calls).toEqual({ perArgument: 3, perArgumentTries: 4, perPathGroups: 1, perPathFallbacks: 1, perPathTries: 2 });
    expect(summary.tokens).toEqual({ perArgument: { input: 2700, output: 600 }, perPath: { input: 1500, output: 700 } });
  });
});

describe("the mode, on the scripted gates (nothing spent)", () => {
  it("asks one grouped call per path and model, the single call for what it left out, and writes its rows; the transcript is unchanged", async () => {
    const transcripts = folder();
    mkdirSync(join(transcripts, "q1"));
    const text = JSON.stringify(transcript());
    writeFileSync(join(transcripts, "q1", "transcript.json"), text);
    const out = folder();
    const observer = new PracticeGateObserver();
    const dry = practicePanelCompareDryPorts();
    const report = await runPracticePanelCompareMode({ config, targets, ports: { deepinfra: observer.wrap("deepinfra", dry.deepinfra),
      anthropic: observer.wrap("anthropic", dry.anthropic) }, observer, bound: practiceRunnerPolicy(config).bounds.JUDGE,
      ...practicePanelCompareScoring(START_TEXT), transcripts, runId: null, threshold: 0.35, folder: out, dry: true, startedAt: new Date(0),
      sleep: async () => undefined });
    expect(report).toMatchObject({ mode: "panel-compare", verdict: "PASS", exitCode: 0 });
    const summary = report.summary as ReturnType<typeof practicePanelCompareSummary>;
    // Three groups (b1×A of 3, b1×B of 2, b2×A of 2); the script leaves out each group's last node, which the single call scores.
    expect(summary.calls).toMatchObject({ perArgument: 7, perPathGroups: 3, perPathFallbacks: 3 });
    expect(summary).toMatchObject({ compared: 7, viaPath: 4, viaFallback: 3, notScored: 0 });
    // The places the grouped calls showed their scored arguments in, and no critic's basis says REAL_ATTACK either way.
    expect(summary.byPlace.reduce((sum, row) => sum + row.compared, 0)).toBe(4);
    expect(summary.realAttack).toEqual({ perArgument: 0, perPath: 0 });
    expect(summary.control).toBeNull();
    expect(readFileSync(join(transcripts, "q1", "transcript.json"), "utf8")).toBe(text);
    const log = readFileSync(join(out, "panel-compare.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { kind: string });
    expect(log[0]!.kind).toBe("start");
    expect(log.filter((line) => line.kind === "group")).toHaveLength(3);
    expect(log.at(-1)!.kind).toBe("end");
    // The grades are the engine's honest grades under the start scoring.
    expect((report.scores as PanelCompareScore[]).every((row) => row.perArgument >= 0 && row.perArgument <= 1)).toBe(true);
    expect(SCORING.terms.length).toBeGreaterThan(0);
  });

  it("a debate whose judges were told what the person asked for: the grouped call is told the same, in the words that go with it", async () => {
    const WANTED = "A plan for the second pier with each step in order.";
    const told = (wanted: string | undefined) => {
      sequence = 0;
      return buildPracticeTranscript({ run: { runId: RUN_ID } as never, attempts: [...panelAttempts("root", MODEL_A, STATEMENTS.root0, 0.7, false, wanted),
        ...panelAttempts("JUDGE:critic:root0:r1:p0", MODEL_A, STATEMENTS.critic0, 0.4, false, wanted)] as never, answer: null, inspection: null, story: null, unavailable: [] });
    };
    const groupedCallsOf = async (wanted: string | undefined) => {
      const transcripts = folder();
      writeFileSync(join(transcripts, "transcript.json"), JSON.stringify(told(wanted)));
      const frames: ReturnType<typeof readPromptFrame>[] = [];
      const dry = practicePanelCompareDryPorts();
      const listening = (port: typeof dry.deepinfra): typeof dry.deepinfra => ({ execute: (request) => {
        frames.push(readPromptFrame(openingsDryPacket(request.requestBody).packet));
        return port.execute(request);
      } });
      expect(await runPracticePanelCompareMode({ config, targets, ports: { deepinfra: listening(dry.deepinfra), anthropic: listening(dry.anthropic) },
        observer: new PracticeGateObserver(), bound: practiceRunnerPolicy(config).bounds.JUDGE, ...practicePanelCompareScoring(START_TEXT), transcripts,
        runId: null, threshold: 0.35, folder: folder(), dry: true, startedAt: new Date(0), sleep: async () => undefined })).toMatchObject({ verdict: "PASS" });
      return frames.filter((frame) => frame.fields.some((field) => field.name === "nodes"));
    };
    const [asked] = await groupedCallsOf(WANTED);
    expect(asked!.contractId).toBe("judge.panel.path.answer.v1");
    expect(asked!.fields.slice(0, 2)).toEqual([{ name: "question_line", content: Q }, { name: "wanted", content: WANTED }]);
    const [today] = await groupedCallsOf(undefined);
    expect(today!.contractId).toBe("judge.panel.path.length.v1");
    expect(today!.fields.map((field) => field.name)).not.toContain("wanted");
  });

  it("--run keeps one run id; an unknown one is refused; the command line takes the mode with --dry, --run and --threshold", async () => {
    const transcripts = folder();
    writeFileSync(join(transcripts, "transcript.json"), JSON.stringify(transcript()));
    const observer = new PracticeGateObserver();
    const dry = practicePanelCompareDryPorts();
    const base = { config, targets, ports: { deepinfra: dry.deepinfra, anthropic: dry.anthropic }, observer,
      bound: practiceRunnerPolicy(config).bounds.JUDGE, ...practicePanelCompareScoring(START_TEXT), transcripts, threshold: 0.35, dry: true,
      startedAt: new Date(0), sleep: async () => undefined };
    await expect(runPracticePanelCompareMode({ ...base, runId: "33333333-3333-4333-8333-333333333333", folder: folder() }))
      .rejects.toMatchObject({ code: "PRACTICE_PANEL_COMPARE_RUN_NOT_FOUND" });
    expect(await runPracticePanelCompareMode({ ...base, runId: RUN_ID, folder: folder() })).toMatchObject({ verdict: "PASS" });
    // --control: today's call asked once more for every pair (the noise), through its own gateway (never counted as the grouped way's).
    const controlled = await runPracticePanelCompareMode({ ...base, runId: RUN_ID, control: true, folder: folder() });
    const summary = controlled.summary as ReturnType<typeof practicePanelCompareSummary>;
    expect(summary.control).toMatchObject({ compared: 7 });
    expect(summary.calls).toMatchObject({ perPathGroups: 3, perPathFallbacks: 3 });
    const lines: string[] = [];
    const result = await runPractice(["panel-compare", "--dry", "--transcripts", transcripts, "--run", RUN_ID, "--threshold", "0.4", "--out", join(folder(), "out")],
      {}, { log: (line) => { lines.push(line); } });
    expect(result.exitCode).toBe(0);
    expect(result.report).toMatchObject({ mode: "panel-compare", threshold: 0.4, runId: RUN_ID });
    const refused = await runPractice(["panel-compare", "--dry", "--transcripts", transcripts, "--threshold", "2", "--out", join(folder(), "o")], {},
      { log: () => undefined });
    expect(refused.report).toMatchObject({ reasons: [expect.stringContaining("PRACTICE_FLAG_VALUE_INVALID")] });
    const otherMode = await runPractice(["rescore", "--transcripts", transcripts, "--run", RUN_ID], {}, { log: () => undefined });
    expect(otherMode.exitCode).not.toBe(0);
  });
});
