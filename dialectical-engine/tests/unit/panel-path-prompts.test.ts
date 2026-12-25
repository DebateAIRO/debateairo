// Grouped panel scoring: ONE call per scoring model per path, every argument still scored on its own. The three contracts are
// sealed with engine 2's (never the judge seal); what code fixes is pinned here: the ids, the words, the closed material, the
// shuffled order per scoring model (the same on a replay), the code-made ids (never an author), each entry read on its own, and
// today's single call as the fallback for exactly the arguments the grouped reply does not score usably. Data is made up.
import { describe, expect, it } from "vitest";
import { DIG_RESULT_REPORT_SEALED_CONTRACTS, END_GAME_SEALED_CONTRACTS, PATH_REWRITE_V4_SEALED_CONTRACTS } from "@debateai/story";
import {
  JUDGEMENT_PROMPT_CONTRACT_FINGERPRINT_TEXT, PANEL_ANSWER_FORM, PANEL_INSTRUCTIONS, PANEL_PATH_ANSWER_FORM, PANEL_PATH_CONTRACT_IDS,
  PANEL_PATH_SEALED_CONTRACTS, PANEL_PATH_INSTRUCTIONS, PANEL_PATH_LENGTH_SENTENCE, PANEL_PATH_LIMITS, PanelPathJudge, WEB_PANEL_EXTRACT_SENTENCE,
  classifyPanelPathReply, framePanelPathCall, panelPathNodesBytes, panelPathNodesText, panelPathOrder, panelPathWithFallback, readPanelPathAssessments,
  readPanelPathReply, type JudgeAssessment
} from "@debateai/judgement";
import { LENGTH_GUIDANCE_START, TypedDomainError, questionLanguageSentence } from "@debateai/kernel";
import { readPromptFrame, type ProviderCallRequest, type ProviderGateway } from "@debateai/providers";
import { engineSealedContracts } from "../../apps/runner/src/engine-contracts.js";
// Intent first, part 2: a result debate's wordings, one block before the end game's.
import { RESULT_LEG_SEALED_CONTRACTS, WEB_RESULT_SEALED_CONTRACTS } from "@debateai/judgement";
import { START_LIST_RESULT_SEALED_CONTRACTS } from "@debateai/map";
import { PATH_OUTCOME_RESULT_SEALED_CONTRACTS } from "@debateai/story";
// The end game, stage 2: its seven sealed lists, one block at the end of the seal.
import { ANSWER_JUDGE_SEALED_CONTRACTS, ANSWER_LEG_SEALED_CONTRACTS, WEB_EXAMPLE_READER_SEALED_CONTRACTS } from "@debateai/judgement";
import { PATH_GAP_END_GAME_SEALED_CONTRACTS } from "@debateai/map";
import { END_GAME_WRITING_SEALED_CONTRACTS, LEFTOVER_SEALED_CONTRACTS, PATH_OUTCOME_END_GAME_SEALED_CONTRACTS, PATH_REWRITE_END_GAME_SEALED_CONTRACTS, PATH_REWRITE_END_GAME_V2_SEALED_CONTRACTS } from "@debateai/story";

const Q = "Should the town build a second pier before next summer?";
const EN = { code: "en", name: "English" };
const GUIDE = { words: 60, languageCode: "en", charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord };
const NODES = [
  { key: "JUDGE:critic:root0:r1:p0", statement: "The pier would cost more than the harbour earns in ten years." },
  { key: "JUDGE:defender:root0:r1:p0", statement: "Ferry traffic doubled, so a second berth pays for itself." },
  { key: "JUDGE:critic:root0:r1:p1", statement: "Winter storms closed the old pier for six weeks last year." }
];
const assessment = (grade: number): JudgeAssessment => ({
  steelman: { summary: "Fair.", fidelity: grade }, critic: { summary: "A counter.", counterargumentStrength: 1 - grade, basis: "PLAUSIBLE_COUNTER" },
  evidence: { quality: grade, relevance: grade }, context: { fit: grade, ambiguityFlags: [] }, fallacy: { severity: 1 - grade, fatalFlags: [] }
});

describe("the three drafted contracts", () => {
  it("are named in seal order, last in the engine seal but for the dig brief's and what a dig gives back, appended after them; never in the judge seal", () => {
    expect(PANEL_PATH_SEALED_CONTRACTS.map((contract) => contract.contractId))
      .toEqual(["judge.panel.path.v1", "judge.panel.path.length.v1", "judge.panel.path.length.sources.v1"]);
    expect(Object.values(PANEL_PATH_CONTRACT_IDS)).toEqual(PANEL_PATH_SEALED_CONTRACTS.map((contract) => contract.contractId));
    const sealed = engineSealedContracts().map((contract) => contract.contractId);
    // After them: the dig brief, then what a dig gives back (the dig's own rewrite v4, the update's writers and check, the story v3), then
    // the dig brief v2, then the writers whose form says the rules code holds their reply to, then the one check on a dig of a public debate,
    // then the first debate's story v7, then the report's graphics.
    const after = ["dig.brief.v1", ...[...PATH_REWRITE_V4_SEALED_CONTRACTS, ...DIG_RESULT_REPORT_SEALED_CONTRACTS].map((contract) => contract.contractId),
      "dig.brief.v2", "path.outcome.v2", "path-rewrite.writer.v5", "path-rewrite.climb-writer.v1", "public.dig-check.v1", "story.paths.v7", "report.graphic.v1", "report.story.v4",
      // Intent first, part 2: a result debate's wordings, one block.
      ...[...START_LIST_RESULT_SEALED_CONTRACTS, ...RESULT_LEG_SEALED_CONTRACTS, ...WEB_RESULT_SEALED_CONTRACTS, ...PATH_OUTCOME_RESULT_SEALED_CONTRACTS].map((contract) => contract.contractId),
      // The end game's twelve (stage 1).
      ...END_GAME_SEALED_CONTRACTS.map((contract) => contract.contractId),
      // The end game, stage 2: its forty-nine, last.
      ...[...ANSWER_LEG_SEALED_CONTRACTS, ...ANSWER_JUDGE_SEALED_CONTRACTS, ...PATH_GAP_END_GAME_SEALED_CONTRACTS, ...PATH_OUTCOME_END_GAME_SEALED_CONTRACTS,
        ...PATH_REWRITE_END_GAME_SEALED_CONTRACTS, ...WEB_EXAMPLE_READER_SEALED_CONTRACTS, ...END_GAME_WRITING_SEALED_CONTRACTS, ...LEFTOVER_SEALED_CONTRACTS, ...PATH_REWRITE_END_GAME_V2_SEALED_CONTRACTS].map((contract) => contract.contractId)];
    expect(sealed.slice(-after.length - 3, -after.length)).toEqual(PANEL_PATH_SEALED_CONTRACTS.map((contract) => contract.contractId));
    expect(sealed.slice(-after.length)).toEqual(after);
    for (const contract of PANEL_PATH_SEALED_CONTRACTS) {
      expect(JUDGEMENT_PROMPT_CONTRACT_FINGERPRINT_TEXT, contract.contractId).not.toContain(contract.contractId);
    }
  });

  it("say to assess every node on its own, never compared or ranked, the order meaning nothing; then the single panel's rules", () => {
    expect(PANEL_PATH_INSTRUCTIONS).toBe("Assess each debate node listed in nodes; each was authored by another participant. Assess every "
      + "node on its own, exactly as you would if it were the only node you were shown: do not compare the nodes with one another, do not "
      + "rank them, and never let what you think of one node change your assessment of another. The order of the nodes means nothing, "
      + "and no other node is a supplied attack on the node you assess. "
      + "Do not restate, rewrite or re-author any statement; assess each statement exactly as supplied. Never invent evidence, citations, "
      + "or sources. Score relevance against the question asked. Use REAL_ATTACK only for a supplied attack; otherwise use "
      + "PLAUSIBLE_COUNTER and say so.");
    // The single panel's own rules, word for word, after its first sentence (said there of one node).
    expect(PANEL_PATH_INSTRUCTIONS.endsWith(PANEL_INSTRUCTIONS.slice(PANEL_INSTRUCTIONS.indexOf("Never invent")))).toBe(true);
    expect(PANEL_PATH_INSTRUCTIONS).not.toMatch(/\bmaker\b|\bmodel\b|\bscore of\b|other assessments/iu);
    expect(PANEL_PATH_SEALED_CONTRACTS[1]!.instruction).toBe(`${PANEL_PATH_INSTRUCTIONS} ${PANEL_PATH_LENGTH_SENTENCE}`);
    expect(PANEL_PATH_SEALED_CONTRACTS[2]!.instruction).toBe(`${PANEL_PATH_INSTRUCTIONS} ${WEB_PANEL_EXTRACT_SENTENCE} ${PANEL_PATH_LENGTH_SENTENCE}`);
  });

  it("ask for the single panel's object once per node, under the node's id", () => {
    expect(PANEL_PATH_ANSWER_FORM).toContain("\"assessments\": [one object for every node in nodes, each node exactly once");
    expect(PANEL_PATH_ANSWER_FORM).toContain("\"node\": the node's id exactly as given in nodes");
    expect(PANEL_PATH_ANSWER_FORM).toContain(PANEL_ANSWER_FORM.slice(PANEL_ANSWER_FORM.indexOf("{")));
    for (const contract of PANEL_PATH_SEALED_CONTRACTS) expect(contract.answerForm).toBe(PANEL_PATH_ANSWER_FORM);
  });
});

describe("the order a scoring model reads the arguments in", () => {
  const keys = Array.from({ length: 8 }, (_unused, at) => `arg-${String(at)}`);
  const seed = { runId: "11111111-1111-4111-8111-111111111111", providerRef: "preview:model-a", pathRef: "b1" };

  it("is a shuffle of the keys, the same on a replay and whatever order they come in", () => {
    const order = panelPathOrder(seed, keys);
    expect([...order].sort()).toEqual([...keys].sort());
    expect(panelPathOrder(seed, keys)).toEqual(order);
    expect(panelPathOrder(seed, [...keys].reverse())).toEqual(order);
    expect(panelPathOrder({ ...seed, runId: seed.runId.toUpperCase() }, keys)).toEqual(order);
  });

  it("differs from one scoring model to another, and from one path to another", () => {
    const order = panelPathOrder(seed, keys);
    expect(panelPathOrder({ ...seed, providerRef: "preview:model-b" }, keys)).not.toEqual(order);
    expect(panelPathOrder({ ...seed, pathRef: "b2" }, keys)).not.toEqual(order);
    expect(() => panelPathOrder(seed, ["a", "a"])).toThrow("PANEL_PATH_KEYS_NOT_DISTINCT");
  });

  it("shows each node under a code-made id in that order, with its statement and cited passage only", () => {
    const order = ["k2", "k1"];
    const text = panelPathNodesText([{ key: "k1", statement: "One." }, { key: "k2", statement: "Two.", citedExtract: "{\"quote\":\"q\"}" }], order);
    expect(JSON.parse(text)).toEqual([{ id: "n1", statement: "Two.", cited_extract: "{\"quote\":\"q\"}" }, { id: "n2", statement: "One." }]);
    expect(text).not.toContain("k1");
    expect(() => panelPathNodesText([{ key: "k1", statement: "One." }], ["k2"])).toThrow("PANEL_PATH_ORDER_INVALID");
  });
});

describe("the framed grouped call", () => {
  it("reads the question, the nodes, the length and the question's language, in that order, under the lengthed draft", () => {
    const { framed, order, contractId } = framePanelPathCall({ runId: "r", questionLine: Q, questionLanguage: EN, length: GUIDE,
      pathRef: "b1", providerRef: "preview:model-a", nodes: NODES });
    const frame = readPromptFrame(framed.packet);
    expect(contractId).toBe("judge.panel.path.length.v1");
    expect(frame.contractId).toBe(contractId);
    expect(frame.fields.map((field) => field.name)).toEqual(["question_line", "nodes", "length", "question_language"]);
    const shown = JSON.parse(frame.fields[1]!.content) as { id: string; statement: string }[];
    expect(shown.map((node) => node.statement)).toEqual(order.map((key) => NODES.find((node) => node.key === key)!.statement));
    expect(framed.packet.messages[0]!.content).toContain(questionLanguageSentence(EN));
    // No author key, no seat, no other score is anywhere in the packet.
    expect(JSON.stringify(framed.packet)).not.toMatch(/JUDGE:|defender|root0/u);
  });

  it("a cited passage takes the sources draft, which needs a length; the recorded length's own words may stand in", () => {
    const sourced = [{ ...NODES[0]!, citedExtract: "{\"quote\":\"The harbour earned 2 million.\"}" }, NODES[1]!];
    expect(framePanelPathCall({ runId: "r", questionLine: Q, length: GUIDE, pathRef: "b1", providerRef: "p", nodes: sourced }).contractId)
      .toBe("judge.panel.path.length.sources.v1");
    expect(() => framePanelPathCall({ runId: "r", questionLine: Q, pathRef: "b1", providerRef: "p", nodes: sourced }))
      .toThrow(TypedDomainError);
    const recorded = framePanelPathCall({ runId: "r", questionLine: Q, lengthText: "about 60 words", pathRef: "b1", providerRef: "p", nodes: NODES });
    expect(readPromptFrame(recorded.framed.packet).fields.find((field) => field.name === "length")?.content).toBe("about 60 words");
    expect(framePanelPathCall({ runId: "r", questionLine: Q, pathRef: "b1", providerRef: "p", nodes: NODES }).contractId).toBe("judge.panel.path.v1");
    expect(() => framePanelPathCall({ runId: "r", questionLine: Q, pathRef: "b1", providerRef: "p", nodes: [] })).toThrow("PANEL_PATH_NODES_EMPTY");
  });
});

describe("a grouped reply, read entry by entry", () => {
  const order = ["a", "b", "c", "d"];
  const read = (entries: unknown[]) => readPanelPathReply(entries, order, (entry) => (typeof entry.grade === "number" ? entry.grade : null));

  it("keeps each usable entry by its key; a missing, doubled, malformed or unknown one is missing, never guessed", () => {
    const result = read([{ node: "n1", grade: 0.5 }, { node: "n2", grade: 0.6 }, { node: "n2", grade: 0.7 }, { node: "n3", grade: "high" },
      { node: "n9", grade: 0.1 }, { grade: 0.2 }, "junk"]);
    expect([...result.assessed]).toEqual([["a", 0.5]]);
    expect(result.missing).toEqual(["b", "c", "d"]);
  });

  it("the gateway accepts a reply with an assessments list; each entry is then read with the single panel's own schema", () => {
    expect(classifyPanelPathReply(JSON.stringify({ assessments: [] })).parseStatus).toBe("PARSED");
    expect(classifyPanelPathReply("{\"scores\": []}").parseStatus).not.toBe("PARSED");
    const content = JSON.stringify({ assessments: [{ node: "n1", ...assessment(0.8) }, { node: "n2", ...assessment(0.3), critic: { summary: "x" } },
      { node: "n3", ...assessment(0.6) }] });
    const result = readPanelPathAssessments({ content, order: ["a", "b", "c"], questionLine: Q, questionLanguage: EN });
    expect([...result.assessed.keys()]).toEqual(["a", "c"]);
    expect(result.assessed.get("a")).toEqual(assessment(0.8));
    expect(result.missing).toEqual(["b"]);
    expect(readPanelPathAssessments({ content: "not json", order: ["a"], questionLine: Q }).missing).toEqual(["a"]);
  });
});

describe("the fallback: today's single call for exactly what the grouped call did not score", () => {
  it("asks the group once, then the single call only for the missing arguments", async () => {
    const singles: string[] = [];
    const result = await panelPathWithFallback<number>({
      keys: ["a", "b", "c"],
      askGroup: async (keys) => ({ assessed: new Map([["a", 1], ["c", 3]]), missing: keys.filter((key) => key === "b") }),
      askOne: async (key) => { singles.push(key); return 20; }
    });
    expect(singles).toEqual(["b"]);
    expect(result.groupCalls).toBe(1);
    expect(result.singleCalls).toBe(1);
    expect([...result.assessed].map(([key, value]) => [key, value.value, value.via])).toEqual([["a", 1, "PATH"], ["c", 3, "PATH"], ["b", 20, "SINGLE"]]);
  });

  it("a grouped call that fails sends all its arguments to the single call; a failed single is listed; a spend stop leaves as it came", async () => {
    const failed = await panelPathWithFallback<number>({ keys: ["a", "b"], askGroup: async () => { throw new Error("boom"); },
      askOne: async (key) => { if (key === "b") throw new Error("down"); return 5; } });
    expect(failed.singleCalls).toBe(2);
    expect(failed.failed).toEqual(["b"]);
    const stop = new TypedDomainError("RUN_COST_ENVELOPE_EXHAUSTED", "stop");
    await expect(panelPathWithFallback<number>({ keys: ["a"], askGroup: async () => { throw stop; }, askOne: async () => 1 }))
      .rejects.toBe(stop);
  });

  it("splits a large group at the most one call scores", async () => {
    const asked: number[] = [];
    const keys = Array.from({ length: PANEL_PATH_LIMITS.nodesPerCall + 2 }, (_unused, at) => `k${String(at)}`);
    const result = await panelPathWithFallback<number>({ keys,
      askGroup: async (chunk) => { asked.push(chunk.length); return { assessed: new Map(chunk.map((key) => [key, 1] as const)), missing: [] }; },
      askOne: async () => 0 });
    expect(asked).toEqual([PANEL_PATH_LIMITS.nodesPerCall, 2]);
    expect(result.groupCalls).toBe(2);
  });

  it("Task 28c: splits where the points would be too much for one request, in their order, one alone always asked; a part is told its number, a whole group is not", async () => {
    expect(PANEL_PATH_LIMITS).toEqual({ nodesPerCall: 12, nodesBytesPerCall: 160_000 });
    const partsOf = async (nodes: readonly { key: string; statement: string; citedExtract?: string }[]) => {
      const asked: (readonly [readonly string[], ...unknown[]])[] = [];
      const some = (keys: readonly string[]) => nodes.filter((node) => keys.includes(node.key));
      await panelPathWithFallback<number>({ keys: nodes.map((node) => node.key), bytesOf: (keys) => panelPathNodesBytes(some(keys)),
        askGroup: async (...input) => { asked.push(input); return { assessed: new Map(input[0].map((key) => [key, 1] as const)), missing: [] }; }, askOne: async () => 0 });
      for (const [keys] of asked) if (keys.length > 1) expect(panelPathNodesBytes(some(keys))).toBeLessThanOrEqual(160_000);
      expect(asked.flatMap(([keys]) => keys)).toEqual(nodes.map((node) => node.key));
      return asked.map(([keys, ...part]) => [keys.length, ...part]);
    };
    const twelve = (citedExtract?: string) => Array.from({ length: 12 }, (_unused, at) => ({ key: `k${String(at)}`, statement: "Rest the dough.", ...(citedExtract === undefined ? {} : { citedExtract }) }));
    expect(await partsOf(twelve())).toEqual([[12]]);
    expect(await partsOf(twelve(JSON.stringify({ id: "S1-1", quote: "r".repeat(16_000) })))).toEqual([[9, 1], [3, 2]]);
    // A text of quote marks grows each time it is quoted: it is counted as it is sent.
    const marks = await partsOf(twelve(JSON.stringify({ id: "S1-1", quote: "\"".repeat(4_000) })));
    expect(marks.length).toBeGreaterThan(1);
    expect(await partsOf([{ key: "long", statement: "s".repeat(200_000) }, { key: "short", statement: "s" }])).toEqual([[1, 1], [1, 2]]);
  });
});

describe("PanelPathJudge.assessPath through a gateway", () => {
  it("makes one call with the grouped packet and reads each argument by its key", async () => {
    const requests: ProviderCallRequest[] = [];
    const gateway: ProviderGateway = {
      call: async (request: ProviderCallRequest) => {
        requests.push(request);
        const shown = JSON.parse(readPromptFrame(request.packet).fields.find((field) => field.name === "nodes")!.content) as { id: string }[];
        const content = JSON.stringify({ assessments: shown.slice(0, 2).map((node, at) => ({ node: node.id, ...assessment(0.4 + at / 10) })) });
        expect(request.classifyContent?.(content).parseStatus).toBe("PARSED");
        return { content, rawArtifactRef: "artifact:1", ledgerEntryRef: "ledger:1" } as never;
      }
    };
    const result = await new PanelPathJudge(gateway).assessPath({ runId: "r", subjectItemId: "s", callSiteKey: "PANEL-PATH:b1:p", questionLine: Q,
      questionLanguage: EN, length: GUIDE, pathRef: "b1", providerRef: "preview:model-a", contractHash: "h".repeat(64),
      bound: { maxAttempts: 1, tokenCeiling: 4096, deadlineMs: 5000 }, nodes: NODES });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.guidedWords).toBe(GUIDE.words * NODES.length);
    expect(result.judgementRef).toBe("artifact:1");
    expect([...result.assessed.keys()]).toEqual(result.order.slice(0, 2));
    expect(result.missing).toEqual(result.order.slice(2));
  });
});
