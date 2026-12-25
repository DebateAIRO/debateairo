// tests/unit/leftovers-run.test.ts
// The end game, stage 2, Task 35c: THE STEP AS ONE RUN OF A DEBATE HOLDS IT. It exists only when both its instructions are in the engine's seal; it
// asks through the gateway it is given, under its own subject; it knows whether the answer's writing has begun; and what it leaves open on its record
// goes to the site. The book of calls is the runner's own; the AIs are stand-ins. Data made up.
import { describe, expect, it } from "vitest";
import { attemptCeilingForPhase, parseCostEnvelopeBasis } from "@debateai/budget";
import type { Notebook, NotebookEntry } from "@debateai/contract";
import { TypedDomainError, heldScrutinyRoundsOf } from "@debateai/kernel";
import { readPromptFrame, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway } from "@debateai/providers";
import { computeStructuralCeilingBasis, debateShapePolicyStartValues, resolveDebateShapeV2, type DebateShapeV2Input } from "@debateai/register";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import { END_GAME_WRITE_V2_CONTRACT_ID, LEFTOVER_SEALED_CONTRACTS } from "@debateai/story";
import { materialField } from "../../apps/runner/src/end-game.js";
import { ENGINE_SEALED_CONTRACT_IDS, engineContractHash } from "../../apps/runner/src/engine-contracts.js";
import { LEFTOVERS_SUBJECT, leftoverPlacesArgued, leftoversStepOf } from "../../apps/runner/src/leftovers-run.js";
import {
  callCreditsOf, createReplayBook, recordedCalls, replayingGateway, type RecordedAttempt, type ReplayBook
} from "../../apps/runner/src/run-replay.js";

const RUN = "run-1";
const STOP = new TypedDomainError("RUNNER_CLAIM_LOST", "this copy of the run must stop");
const SEALED = [...ENGINE_SEALED_CONTRACT_IDS, ...LEFTOVER_SEALED_CONTRACTS.map((contract) => contract.contractId)];
const gap = (no: number, text: string): NotebookEntry => ({ ref: `N${String(no)}`, kind: "GAP", status: "NOT_ARGUED", text, path_id: null, path: null, attack: null,
  page: null, reason: null, node_ids: [], leftover: "MISSING_PART" });
const NOTEBOOK: Notebook = { v: 1, entries: [gap(1, "How is it stored?"), gap(2, "How long does it rise?"), gap(3, "Which tin?")], rests_on: [], written: null };
const kept = (callSiteKey: string, actorRef: string, over: Partial<RecordedAttempt> = {}): RecordedAttempt => Object.freeze({ callSiteKey, actorRef, outcome: "OK",
  promptFingerprint: `print ${callSiteKey}`, contractHash: "contract:older", ledgerEntryRef: `entry ${callSiteKey}`, rawArtifactRef: `raw ${callSiteKey}`, thinkingLevel: null,
  attemptId: `attempt ${callSiteKey}|${actorRef}`, charged: true, artifact: null, ...over });
const bookOf = (record: readonly RecordedAttempt[]): ReplayBook => createReplayBook({ calls: recordedCalls(record), earlierNodes: [], credits: callCreditsOf(record) });
const answered = (request: ProviderCallRequest, said: unknown): RecordedAttempt => kept(request.callSiteKey, request.providerRef, {
  promptFingerprint: canonicalPromptFingerprint(request.packet.messages), contractHash: request.contractHash,
  artifact: Object.freeze({ rawText: JSON.stringify({ id: "x", model: "vendor/model-1", usage: { prompt_tokens: 10, completion_tokens: 5 },
    choices: [{ message: { role: "assistant", content: JSON.stringify(said) }, finish_reason: "stop" }] }),
  provider: "openai-compatible-http", modelId: "vendor/model-1", maker: "vendor", modelVersion: "vendor/model-1", thinkingTokens: null, attempt: 1 }) });

type Copy = Readonly<{ record?: readonly RecordedAttempt[]; writing?: readonly RecordedAttempt[]; places?: number; sealed?: readonly string[]; fails?: (key: string) => Error | null }>;
function copyOf(copy: Copy = {}) {
  const sent: ProviderCallRequest[] = [];
  const record: RecordedAttempt[] = [...copy.record ?? []];
  const waived: string[] = [];
  let reads = 0;
  const vendor: ProviderGateway = { call: async (request): Promise<ProviderCallResult> => {
    sent.push(request);
    const failed = copy.fails?.(request.callSiteKey) ?? null;
    if (failed !== null) throw failed;
    const said = request.callSiteKey.startsWith("LEFTOVER:ATTACK:") ? { change: "In a bag.", why: "It dries out." } : { agrees: true, answer_now: "In a bag.", why: "It holds." };
    record.push(answered(request, said));
    request.classifyContent!(JSON.stringify(said), { finishReason: "stop" });
    return { rawArtifactRef: "raw", ledgerEntryRef: "entry", content: JSON.stringify(said), provider: "openai-compatible-http", model: request.providerRef, maker: request.providerRef, modelVersion: "test" };
  } };
  const waiveCalls = async (_runId: string, ids: readonly string[]): Promise<void> => { waived.push(...ids); };
  const step = leftoversStepOf({ runId: RUN, question: { line: "How do I bake one large panettone?", language: null }, wanted: "A full recipe.", places: copy.places ?? 6,
    members: ["red/one", "green/one", "blue/one"].map((providerRef) => ({ providerRef, maker: providerRef.split("/")[0]! })), oneCompany: false, modelOf: (ref) => ref,
    mainAnswerBook: bookOf(copy.writing ?? []), readBook: async () => { reads += 1; return bookOf(copy.record ?? []); },
    senderOver: (book) => { const over = replayingGateway(book, vendor, undefined, false, waiveCalls); return (request) => over.call(request); }, structureReplay: false, waiveCalls,
    bound: { maxAttempts: 3, tokenCeiling: 16_384, deadlineMs: 300_000 }, endsCopy: (error) => error === STOP, log: () => undefined }, copy.sealed ?? SEALED);
  const argue = (over: Partial<Parameters<NonNullable<typeof step>["argue"]>[0]> = {}) => step!.argue({ notebook: NOTEBOOK, places: step!.places, onRecordOnly: false,
    exampleTextOf: () => null, closing: [materialField("reader", "Plain words.")], ...over });
  return { step, argue, sent, waived, record, reads: () => reads, keys: () => sent.map((request) => request.callSiteKey).sort() };
}

describe("the step of one run", () => {
  it("is there only when both its instructions are in the engine's seal: an unsealed one is never sent", () => {
    expect(copyOf({ sealed: SEALED }).step).toBeDefined();
    for (const missing of LEFTOVER_SEALED_CONTRACTS) expect(copyOf({ sealed: SEALED.filter((id) => id !== missing.contractId) }).step).toBeUndefined();
  });

  it("asks through the gateway it is given, under its own subject, on the served lane, and hands both AIs the question, the wish and the closing boxes", async () => {
    const copy = copyOf({ places: 1 });
    const argued = await copy.argue();
    expect([...argued]).toEqual([["N1", { argument: "It dries out. — In a bag.", reply: "In a bag. — It holds.", agrees: true, change: "In a bag.", answerNow: "In a bag." }]]);
    expect(copy.sent.map((request) => [request.callSiteKey, request.providerRef, request.subjectItemId, request.lane, request.role, request.runId, request.contractHash])).toEqual([
      ["LEFTOVER:ATTACK:1", "red/one", LEFTOVERS_SUBJECT, "served", "JUDGE", RUN, engineContractHash()], ["LEFTOVER:REPLY:1", "green/one", LEFTOVERS_SUBJECT, "served", "JUDGE", RUN, engineContractHash()]]);
    expect(copy.sent.map((request) => readPromptFrame(request.packet).fields.map((field) => field.name))).toEqual([
      ["question", "wanted", "open_point", "settled_so_far", "reader"], ["question", "wanted", "open_point", "settled_so_far", "proposal", "reader"]]);
  });

  it("knows whether an answer's writing has begun, of any release: one that is not known counts, an ordinary answer's does not", () => {
    const began = (...writing: RecordedAttempt[]): boolean => copyOf({ writing }).step!.writingBegan();
    expect(began()).toBe(false);
    expect(began(kept("COMPOSER:SYNTHESIZER:INITIAL:1", "red/one", { contractId: "end-game.write.v1" }))).toBe(true);
    expect(began(kept("COMPOSER:SYNTHESIZER:RETRY:5", "red/one", { contractId: END_GAME_WRITE_V2_CONTRACT_ID }))).toBe(true);
    expect(began(kept("COMPOSER:SYNTHESIZER:INITIAL:1", "red/one", { contractId: null }))).toBe(true);
    expect(began(kept("COMPOSER:SYNTHESIZER:INITIAL:1", "red/one", { contractId: "report.answer.v4" }))).toBe(false);
  });

  it("a copy that stopped in the middle: the next one reads back what was answered and buys only the rest", async () => {
    const first = copyOf({ fails: (key) => (key === "LEFTOVER:REPLY:2" ? STOP : null) });
    await expect(first.argue()).rejects.toBe(STOP);
    const next = copyOf({ record: first.record });
    const argued = await next.argue();
    expect([...argued.keys()]).toEqual(["N1", "N2", "N3"]);
    expect(first.record.map((one) => one.callSiteKey).filter((key) => next.keys().includes(key))).toEqual([]);
    expect(next.waived).toEqual([]);
    // Everything asked before the first call: one book for that, one for the calls.
    expect(next.reads()).toBe(2);
  });

  it("less room now than an earlier copy had: its three pairs are read back, and nothing new is bought", async () => {
    const first = copyOf({ places: 3 });
    await first.argue();
    const next = copyOf({ record: first.record });
    expect((await next.argue({ places: 1 })).size).toBe(3);
    expect([next.sent, next.waived]).toEqual([[], []]);
  });

  it("the writing has begun: a half-made pair is not finished, and its open charge goes to the site when the answer is stored, once", async () => {
    const first = copyOf({ places: 2, fails: (key) => (key === "LEFTOVER:REPLY:2" ? new Error("down") : null) });
    await first.argue();
    const next = copyOf({ record: first.record, writing: [kept("COMPOSER:SYNTHESIZER:INITIAL:1", "red/one", { contractId: "end-game.write.v1" })] });
    expect([...(await next.argue({ places: 0, onRecordOnly: next.step!.writingBegan() })).keys()]).toEqual(["N1"]);
    expect([next.sent, next.waived]).toEqual([[], []]);
    await next.step!.waiveRest();
    await next.step!.waiveRest();
    expect(next.waived).toEqual(["attempt LEFTOVER:ATTACK:2|green/one"]);
  });

  it("nothing is handed to the site before the step was asked for anything", async () => {
    const copy = copyOf({ record: [kept("LEFTOVER:ATTACK:1", "red/one")] });
    await copy.step!.waiveRest();
    expect([copy.waived, copy.reads()]).toEqual([[], 0]);
  });
});

describe("how many places a run really has", () => {
  const plan = (roundsPerNode: number) => ({ scrutiny: { roundsPerNode } });
  it("those of the rounds its plan leaves out, and none when it argues every paid round after all", () => {
    expect(leftoverPlacesArgued({ roundsPerPoint: 2, pointsPerDebate: 6 }, plan(1))).toBe(6);
    expect(leftoverPlacesArgued({ roundsPerPoint: 2, pointsPerDebate: 6 }, plan(2))).toBe(0);
    expect(leftoverPlacesArgued({ roundsPerPoint: 3, pointsPerDebate: 15 }, plan(1))).toBe(30);
    expect(leftoverPlacesArgued({ roundsPerPoint: 1, pointsPerDebate: 6 }, plan(0))).toBe(6);
    expect(leftoverPlacesArgued({ roundsPerPoint: 0, pointsPerDebate: 0 }, plan(0))).toBe(0);
  });
});

describe("the debate's own ceiling of calls", () => {
  const TERMS = Object.freeze({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1, maxCooldownHoldsPerRun: 2, branchingFactor: 2,
    compositionSegmentCap: 3, fixedOrgansPerComposition: 5, reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3 });
  /** What the calls of the arguing may take together, on a receipt with these extra rounds. */
  const bodyCeiling = (shape: DebateShapeV2Input): number =>
    attemptCeilingForPhase(parseCostEnvelopeBasis(computeStructuralCeilingBasis({ ...TERMS, panelSize: 4, depth: 2, shapeV2: shape })), "BODY");

  it("has room for every leftover's two calls, each sent three times: the receipt still counts the held rounds, and each held exchange counts more", () => {
    for (const [plan, scrutiny] of [["plus", "deep"], ["plus", "exhaustive"], ["pro", "exhaustive"]] as const) {
      const paid = resolveDebateShapeV2(debateShapePolicyStartValues(), plan, { depthMode: "fixed", scrutiny, answerLength: "standard", paths: 3, pathsSource: "MENU" }, 4);
      const heldRounds = heldScrutinyRoundsOf(paid.scrutinyRoundsPerPoint);
      const argued = paid.scrutinyRoundsPerPoint - heldRounds;
      const without = bodyCeiling({ ...paid, scrutinyRoundsPerPoint: argued, ...(argued === 0 ? { scrutiny: "standard" as const, scrutinyPointsPerDebate: 0 } : {}) });
      const places = heldRounds * paid.scrutinyPointsPerDebate;
      expect(places, `${plan} ${scrutiny}`).toBeGreaterThan(0);
      expect(bodyCeiling(paid) - without, `${plan} ${scrutiny}`).toBeGreaterThanOrEqual(places * 2 * 3);
    }
  });
});
