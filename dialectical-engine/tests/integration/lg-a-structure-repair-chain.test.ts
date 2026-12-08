// LG-A final review C-1 and I-1: the whole structure-repair chain on a real database. The REAL WalkingSkeletonRunner,
// composed as apps/runner/src/main.ts composes it on the preview WITH the structure-repair route
// (tests/support/preview-debate-harness.ts, `structureRepair: true`), argues a debate over the two preview gates'
// unix-socket doubles (tests/support/preview-gate-stubs.ts) on a migrated embedded PostgreSQL. One step's first reply is
// broken in a way the code fixer cannot mend (a doubled colon: STRUCTURE), and so is the same AI's answer to its own
// follow-up (the same call's second send); the stand-in Haiku then sends that reply back copied word for word, and the
// debate must finish: the fixer -> the same AI asked again -> Haiku's repair -> the stored step -> the terminal facts -> serve.
//
// By design the repaired result keeps the artifact of the try the repair copied (the call's last reply at its key), whose
// ledger row stays FAILED (one OK row per call), and Haiku's own row is OK under REPAIR:STRUCTURE:<original key>. Every reader
// that ties a step's artifact to an OK row must read that pair as answered, and so a last send that got no reply before the
// copy (timed out, or refused unbilled) too; a FAILED row without such a repair stays refused.
// Integration suites are skipped by the CI gate: run this file by hand, alone.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { readTerminalRecordedFacts } from "@debateai/battery";
import {
  BoundedReferenceQueue,
  createCaptureEmitter,
  createCaptureGapCounter,
  createCaptureHealth,
  installCaptureEmitter,
  type CaptureQueueEntry
} from "@debateai/obs-capture";
import { migrate, RunRepository, type Pool } from "@debateai/db";
import { LedgerRepository } from "@debateai/ledger";
import { STRUCTURE_REPAIR_CONTRACT_HASH, STRUCTURE_REPAIR_CONTRACT_ID, readPromptFrame, type PromptPacket } from "@debateai/providers";
import { OWNER_CALL_CONCURRENCY, PANEL_REFS, RUN_RESILIENCE, previewDebateHarness } from "../support/preview-debate-harness.js";
import { runReceiptRefusesStructureRepair } from "../../apps/runner/src/structure-repair-choice.js";
import {
  STUB_EVALUATOR_SATISFIED,
  stubComposition,
  stubJudgement,
  stubReplyLanguage,
  type GateOverride,
  type GateRequest,
  type GateRequestKind
} from "../support/preview-gate-stubs.js";
import { fixtureDiscoveredPanel, fixtureStructuralCeiling } from "../support/discoveredPanel.js";
import { readFramedMaterial, wirePacket } from "../support/framed-packet.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });

beforeAll(async () => { database = await startTestDatabase(); await migrate(database.pool); }, 600_000);
afterEach(async () => {
  await Promise.all(stubClosers.splice(0).map((close) => close()));
  // As tests/integration/obs-l3-s06-runner-binding.test.ts: the emitter a case installed is replaced by a quiet one.
  const health = createCaptureHealth();
  installCaptureEmitter(createCaptureEmitter({ queue: new BoundedReferenceQueue(1), health, gaps: createCaptureGapCounter({ health }) }));
});

/** Every obs capture the process emits from now on (tests/integration/obs-l3-s06-runner-binding.test.ts's recorder). */
function recordCaptures(): CaptureQueueEntry[] {
  const captured: CaptureQueueEntry[] = [];
  const health = createCaptureHealth();
  installCaptureEmitter(createCaptureEmitter({
    queue: { offer(entry) { captured.push(entry); return true; } }, health, gaps: createCaptureGapCounter({ health })
  }));
  return captured;
}
afterAll(async () => { await database?.stop(); });

/* ------------------------------------------------------------------ the ledger's readers (direct rows) */

async function bareRun(): Promise<string> {
  return new RunRepository(database.pool).startRun({
    questionLine: "Does the repair pairing hold?", principal: { kind: "legacy", legacyAskerId: `test:${randomUUID()}` },
    sessionId: randomUUID(), callerScope: "ASKER", asOf: new Date(), askerRiskTier: "casual", effectiveRiskTier: "casual",
    tierSource: "ASKER", tierProvenanceRef: "asker:test", compositionBudgetTier: "low", depthParams: { depth: 1 },
    discoveredPanel: fixtureDiscoveredPanel(1), strangerSampleRate: 0, envelopeBasis: fixtureStructuralCeiling(4), registerVersion: 1,
    batteryVersion: "test", askContract: {}, batteryRows: []
  });
}
const STEP_CONTRACT = "c".repeat(64);
const ITEM = "item:lg-a-pairing";
/**
 * One MODEL_CALL row with its own artifact (the repair rows under the repair contract, as the gateway writes them). `reply`:
 * the reply form the artifact records (none: no form, as before 0120), or "NONE" for a send that got no reply (no artifact);
 * `actorRef`: who was asked (default the step's one AI).
 */
async function call(pool: Pool, runId: string, callSiteKey: string, outcome: "OK" | "FAILED" | "TIMED_OUT" | "REFUSED",
  options: Readonly<{ reply?: "ORIGINAL" | "PATCH" | "FULL" | "LENGTH_RETRY" | "NONE"; actorRef?: string }> = {}): Promise<{ artifact: string | null; entry: string }> {
  const ledger = new LedgerRepository(pool);
  const attemptId = randomUUID();
  const contractHash = callSiteKey.startsWith("REPAIR:STRUCTURE:") ? STRUCTURE_REPAIR_CONTRACT_HASH : STEP_CONTRACT;
  const artifact = options.reply === "NONE" ? null : await ledger.appendRawArtifact({
    artifactId: randomUUID(), attemptId, runId, providerRef: "provider:lg-a", provider: "openai-compatible-http",
    model: "model:lg-a", maker: "maker:lg-a", modelVersion: "v1", rawText: "{}", metadata: {},
    parseStatus: outcome === "OK" ? "PARSED" : "SCHEMA_FAILED", inputHash: "4".repeat(64), contractHash, contentHash: "6".repeat(64),
    ...(options.reply === undefined ? {} : { replyForm: options.reply })
  });
  const now = new Date();
  const entry = await ledger.append({
    runId, attemptId, actionKind: "MODEL_CALL", callSiteKey, subjectItemId: ITEM, stanceAtAction: "UNASSIGNED", outcome,
    actorRef: options.actorRef ?? (callSiteKey.startsWith("REPAIR:STRUCTURE:") ? "preview:claude-haiku-5-5" : "provider:lg-a"),
    inputHash: "7".repeat(64), contractHash, rawArtifactRef: artifact, startedAt: now, finishedAt: now
  });
  return { artifact, entry: entry.ledgerEntryId };
}
const SEAT = "COMPOSER:SYNTHESIZER:INITIAL:1:seat:main";

describe("C-1: the ledger reads a structure-repaired call as answered, and nothing else", () => {
  it("a seat key's FAILED try followed by its OK repair reads OK; an unanswered try, a refused repair and an earlier try stay FAILED", async () => {
    const runId = await bareRun();
    const ledger = new LedgerRepository(database.pool);
    const earlier = await call(database.pool, runId, SEAT, "FAILED");
    const repaired = await call(database.pool, runId, SEAT, "FAILED");
    await call(database.pool, runId, `REPAIR:STRUCTURE:${SEAT}`, "OK");
    const lone = await call(database.pool, runId, "JUDGE:seat:main", "FAILED");
    const refusedRepair = await call(database.pool, runId, "JUDGE:seat:runnerUp", "FAILED");
    await call(database.pool, runId, "REPAIR:STRUCTURE:JUDGE:seat:runnerUp", "FAILED");
    // Another key's repair (the bare JUDGE) answers nothing at JUDGE:seat:main.
    await call(database.pool, runId, "REPAIR:STRUCTURE:JUDGE", "OK");
    const rows = await ledger.readSeatMarkedModelCalls({ runId, workItemId: ITEM, contractHash: STEP_CONTRACT });
    expect(rows.map((row) => [row.artifactRef, row.outcome])).toEqual([
      [earlier.artifact, "FAILED"], [repaired.artifact, "OK"], [lone.artifact, "FAILED"], [refusedRepair.artifact, "FAILED"]
    ]);
    // The repair rows are the repair contract's, never read as a seat key of the step.
    expect(rows.every((row) => !row.callSiteKey.startsWith("REPAIR:"))).toBe(true);
  });

  it("an exhausted site whose last try was repaired is answered; one whose last try was not stays exhausted", async () => {
    const answered = await bareRun();
    await call(database.pool, answered, "COMPOSER:SYNTHESIZER:INITIAL:1", "FAILED");
    const last = await call(database.pool, answered, "COMPOSER:SYNTHESIZER:INITIAL:1", "FAILED");
    await call(database.pool, answered, "REPAIR:STRUCTURE:COMPOSER:SYNTHESIZER:INITIAL:1", "OK");
    const ledger = new LedgerRepository(database.pool);
    expect(await ledger.findExhaustedModelAttempt({ runId: answered, workItemId: ITEM, contractHash: STEP_CONTRACT, maxAttempts: 2 }))
      .toMatchObject({ artifactRef: last.artifact, ledgerEntryRef: last.entry, outcome: "OK" });

    const unanswered = await bareRun();
    await call(database.pool, unanswered, "COMPOSER:SYNTHESIZER:INITIAL:1", "FAILED");
    await call(database.pool, unanswered, "REPAIR:STRUCTURE:COMPOSER:SYNTHESIZER:INITIAL:1", "OK");
    // A later try at the key after the repair: the repair answered the FIRST try, never the last one.
    const after = await call(database.pool, unanswered, "COMPOSER:SYNTHESIZER:INITIAL:1", "FAILED");
    expect(await ledger.findExhaustedModelAttempt({ runId: unanswered, workItemId: ITEM, contractHash: STEP_CONTRACT, maxAttempts: 2 }))
      .toMatchObject({ artifactRef: after.artifact, outcome: "FAILED" });
  });

  // The same AI was asked again before the copy, and its follow-up gave nothing to copy: the copy copied the first reply. Only that
  // call's own later sends stand between the first try and the repair, so the first try reads answered, on a first pass and on a
  // resumed one (the reclaim check reads the site's last try answered, and the seat reader the first try).
  it("a first try parted from its repair only by its own call's later sends (no reply, a re-ask, a resend) reads OK, resumed too", async () => {
    const ledger = new LedgerRepository(database.pool);
    for (const later of [["NONE"], ["FULL"], ["PATCH"], ["LENGTH_RETRY"], ["NONE", "NONE"]] as const) {
      const runId = await bareRun();
      const first = await call(database.pool, runId, SEAT, "FAILED", { reply: "ORIGINAL" });
      // Two sends with no reply: an unbilled refusal and its resend, both REFUSED rows, which no allowance counts.
      const refused = later.length === 2;
      for (const reply of later) await call(database.pool, runId, SEAT, refused ? "REFUSED" : "FAILED", { reply });
      await call(database.pool, runId, `REPAIR:STRUCTURE:${SEAT}`, "OK");
      const rows = await ledger.readSeatMarkedModelCalls({ runId, workItemId: ITEM, contractHash: STEP_CONTRACT });
      expect(rows.find((row) => row.artifactRef === first.artifact)?.outcome, later.join(",")).toBe("OK");
      expect(await ledger.findExhaustedModelAttempt({ runId, workItemId: ITEM, contractHash: STEP_CONTRACT, maxAttempts: refused ? 1 : 2 }),
        later.join(",")).toMatchObject({ outcome: "OK" });
    }
  });

  // A judge call's three sends (its first reply, the short follow-up, the full re-ask), the last one getting no reply, then the copy of
  // the first reply. A resumed run reads the site's last try: it must read answered, or the site reads used up and root 0's ends the
  // work item.
  it("a site whose last send got no reply (timed out, failed, refused unbilled) before its copy reads answered when the run resumes", async () => {
    const ledger = new LedgerRepository(database.pool);
    for (const last of ["TIMED_OUT", "FAILED", "REFUSED"] as const) {
      const runId = await bareRun();
      const first = await call(database.pool, runId, SEAT, "FAILED", { reply: "ORIGINAL" });
      await call(database.pool, runId, SEAT, "FAILED", { reply: "PATCH" });
      const unanswered = await call(database.pool, runId, SEAT, last, { reply: "NONE" });
      await call(database.pool, runId, `REPAIR:STRUCTURE:${SEAT}`, "OK");
      // REFUSED rows count against no allowance, so that site has two tries spent, not three.
      const spent = last === "REFUSED" ? 2 : 3;
      expect(await ledger.findExhaustedModelAttempt({ runId, workItemId: ITEM, contractHash: STEP_CONTRACT, maxAttempts: spent }), last)
        .toMatchObject({ outcome: "OK" });
      const rows = await ledger.readSeatMarkedModelCalls({ runId, workItemId: ITEM, contractHash: STEP_CONTRACT });
      expect(rows.find((row) => row.artifactRef === first.artifact)?.outcome, last).toBe("OK");
      if (last !== "REFUSED") expect(rows.find((row) => row.ledgerEntryRef === unanswered.entry)?.outcome, last).toBe("OK");
    }
  });

  it("another call's try between them still parts a try from a repair: a new call's first send, or another AI's send", async () => {
    const ledger = new LedgerRepository(database.pool);
    for (const parting of [{ reply: "ORIGINAL" as const }, { reply: "FULL" as const, actorRef: "provider:another-ai" },
      { reply: "NONE" as const, actorRef: "provider:another-ai" }]) {
      const runId = await bareRun();
      const first = await call(database.pool, runId, SEAT, "FAILED", { reply: "ORIGINAL" });
      await call(database.pool, runId, SEAT, "FAILED", parting);
      await call(database.pool, runId, `REPAIR:STRUCTURE:${SEAT}`, "OK");
      const rows = await ledger.readSeatMarkedModelCalls({ runId, workItemId: ITEM, contractHash: STEP_CONTRACT });
      expect(rows.find((row) => row.artifactRef === first.artifact)?.outcome, JSON.stringify(parting)).toBe("FAILED");
    }
  });
});

/* ------------------------------------------------------------------ the whole chain (a debate) */

/**
 * The first key's colon doubled (`"segments"::[`): no decode repair mends it and the tolerant reader cannot read it (a
 * missing comma, by contrast, is read as a quote inside a text and refused as CONTENT), so the reply holds no readable
 * JSON and is STRUCTURE (pre-flight PF-A14); every word, number and true/false value is still there to copy.
 */
const breakStructure = (valid: string): string => {
  const broken = valid.replace("\":", "\"::");
  if (broken === valid) throw new Error("test: no key to break");
  return broken;
};
/** The valid reply the stand-in sends for `kind`, as the gate double writes it (stubReplyLanguage for the prose). */
const validReplyFor = (kind: GateRequestKind, chat: string): string => kind === "COMPOSE" ? stubComposition(stubReplyLanguage(chat))
  : kind === "EVALUATOR" ? STUB_EVALUATOR_SATISFIED : stubJudgement("Practice debate point 1.", stubReplyLanguage(chat));

/**
 * The gate override: the FIRST request of `kind` (from DeepInfra when `deepInfraOnly`) is answered broken, and so is the same
 * call's follow-up to it (the same AI asked again: the call's own fence); Haiku's structure-repair request is answered with
 * that reply's valid form, copied word for word. Every other request gets the contract's valid reply.
 */
function breakFirst(kind: GateRequestKind, deepInfraOnly = false, followUp: "broken" | "vendorError" | "valid" = "broken") {
  const seen: { broken: string | null; valid: string | null; fence: string | null; followUps: number; repairs: number; copied: string | null } =
    { broken: null, valid: null, fence: null, followUps: 0, repairs: 0, copied: null };
  const override = (request: GateRequest, chat: string): GateOverride | null => {
    let contractId: string | null = null;
    let fence: string | null = null;
    try {
      contractId = readFramedMaterial(wirePacket(chat)).contractId;
      fence = readPromptFrame(wirePacket(chat) as PromptPacket).fence;
    } catch { contractId = null; }
    if (contractId === STRUCTURE_REPAIR_CONTRACT_ID) {
      seen.repairs += 1;
      if (seen.valid === null) throw new Error("test: a repair asked before any reply was broken");
      seen.copied = readFramedMaterial(wirePacket(chat)).fields.find((field) => field.name === "broken_reply")?.content ?? null;
      return { content: seen.valid };
    }
    if (seen.broken !== null && fence !== null && fence === seen.fence) {
      seen.followUps += 1;
      // "valid": the same AI's follow-up answers in form (the contract's valid reply).
      if (followUp === "valid") return null;
      return followUp === "broken" ? { content: seen.broken } : { vendorStatus: 502 };
    }
    if (seen.broken !== null || request.kind !== kind || (deepInfraOnly && request.provider !== "deepinfra")) return null;
    seen.valid = validReplyFor(kind, chat);
    seen.broken = breakStructure(seen.valid);
    seen.fence = fence;
    return { content: seen.broken };
  };
  return { seen, override };
}

/**
 * The repaired call's rows: its first try, the same AI's follow-up (its artifact the step keeps: the try the repair copied),
 * both FAILED, and Haiku's OK repair right after the follow-up.
 */
async function repairedPair(runId: string) {
  const rows = (await database.pool.query<{
    call_site_key: string; outcome: string; actor_ref: string; raw_artifact_ref: string; model_id: string; maker: string; reply_form: string | null;
    reply_failure_class: string | null;
  }>(
    `SELECT entry.call_site_key, entry.outcome, entry.actor_ref, entry.raw_artifact_ref::text, artifact.model_id, artifact.maker,
            artifact.reply_form, artifact.reply_failure_class
       FROM ledger.ledger_entry AS entry
       JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = entry.raw_artifact_ref
      WHERE entry.run_id=$1 AND entry.action_kind='MODEL_CALL' ORDER BY entry.sequence`, [runId])).rows;
  const repairIndex = rows.findIndex((row) => row.call_site_key.startsWith("REPAIR:STRUCTURE:"));
  expect(repairIndex).toBeGreaterThan(0);
  const repair = rows[repairIndex]!;
  const tries = rows.slice(0, repairIndex).filter((row) => `REPAIR:STRUCTURE:${row.call_site_key}` === repair.call_site_key);
  const original = tries.at(-1)!;
  expect(rows.filter((row) => row.call_site_key.startsWith("REPAIR:STRUCTURE:"))).toHaveLength(1);
  // The first try, then the same AI's full re-ask (nothing in the reply could be read, so nothing to patch), both FAILED.
  expect(tries.slice(-2).map((row) => [row.outcome, row.reply_form, row.reply_failure_class])).toEqual([
    ["FAILED", "ORIGINAL", "STRUCTURE"], ["FAILED", "FULL", "STRUCTURE"]]);
  return { original, repair };
}

describe("I-1: a structure-repaired step on the preview, end to end (fixer -> Haiku -> stored step -> terminal facts -> serve)", () => {
  it("(a) the answer writer's broken reply is repaired: the answer is stored on the original artifact, composer_calls = 1", async () => {
    const debate = await harness.admittedRun("lg-a-writer", { panelRefs: PANEL_REFS, depth: 1 });
    const { seen, override } = breakFirst("COMPOSE");
    const gates = await harness.startGates({}, undefined, override);
    const composed = await harness.previewRunner(gates, "resend", { structureRepair: true });
    const captured = recordCaptures();
    const result = await harness.completedRun(composed, debate, gates);
    expect(seen.broken).not.toBeNull();
    expect([seen.followUps, seen.repairs]).toEqual([1, 1]);
    // Final review M-2: the writer's call ended for the repair, not exhausted: nothing is captured as a provider failure.
    expect(captured.filter((entry) => JSON.stringify(entry).includes("PROVIDER_EXHAUSTED"))).toEqual([]);

    const { original, repair } = await repairedPair(debate.runId);
    expect(original.call_site_key).toMatch(/^COMPOSER:SYNTHESIZER:/u);
    expect(original).toMatchObject({ outcome: "FAILED", reply_failure_class: "STRUCTURE" });
    expect(repair).toMatchObject({ outcome: "OK", model_id: "claude-haiku-5-5", reply_form: "STRUCTURE" });
    const rounds = (await database.pool.query<{ candidate_artifact_ref: string; candidate_call_site_key: string }>(
      `SELECT candidate_artifact_ref::text, candidate_call_site_key FROM serve.synthesis_round WHERE run_id=$1 ORDER BY round`,
      [debate.runId])).rows;
    // The round names the ORIGINAL writer's artifact at its own key (deviation 7), never Haiku's.
    expect(rounds[0]).toEqual({ candidate_artifact_ref: original.raw_artifact_ref, candidate_call_site_key: original.call_site_key });
    const { answer } = await harness.servedAnswer(debate, result.answerId);
    expect(answer).not.toBeNull();
    expect((await readTerminalRecordedFacts(database.pool, debate.runId)).ledger.composerCallCount).toBe(1);
  }, 600_000);

  it("(a2) the writer's follow-up meets a vendor error: the copy copies the first reply, stored on that reply's artifact", async () => {
    const debate = await harness.admittedRun("lg-a-writer-follow-up-dies", { panelRefs: PANEL_REFS, depth: 1 });
    const { seen, override } = breakFirst("COMPOSE", false, "vendorError");
    const gates = await harness.startGates({}, undefined, override);
    const composed = await harness.previewRunner(gates, "resend", { structureRepair: true });
    const result = await harness.completedRun(composed, debate, gates);
    expect(seen.followUps).toBeGreaterThanOrEqual(1);
    expect(seen.repairs).toBe(1);
    expect(seen.copied).toBe(seen.broken);
    const writerRows = (await database.pool.query<{ call_site_key: string; outcome: string; raw_artifact_ref: string | null }>(
      `SELECT entry.call_site_key, entry.outcome, entry.raw_artifact_ref::text FROM ledger.ledger_entry AS entry
        WHERE entry.run_id=$1 AND entry.action_kind='MODEL_CALL' AND entry.call_site_key LIKE 'COMPOSER:SYNTHESIZER:%' ORDER BY entry.sequence`,
      [debate.runId])).rows;
    // The first try, then the follow-up's failed send(s), all before the repair; the round names the FIRST try's artifact.
    expect(writerRows.length).toBeGreaterThanOrEqual(2);
    expect(writerRows.every((row) => row.outcome !== "OK")).toBe(true);
    const rounds = (await database.pool.query<{ candidate_artifact_ref: string }>(
      `SELECT candidate_artifact_ref::text FROM serve.synthesis_round WHERE run_id=$1 ORDER BY round`, [debate.runId])).rows;
    expect(rounds[0]!.candidate_artifact_ref).toBe(writerRows[0]!.raw_artifact_ref);
    expect((await harness.servedAnswer(debate, result.answerId)).answer).not.toBeNull();
  }, 600_000);

  it("(b) the answer checker's broken verdict is repaired: the verdict is stored and the round completes", async () => {
    const debate = await harness.admittedRun("lg-a-checker", { panelRefs: PANEL_REFS, depth: 1 });
    const { seen, override } = breakFirst("EVALUATOR");
    const gates = await harness.startGates({}, undefined, override);
    const composed = await harness.previewRunner(gates, "resend", { structureRepair: true });
    const result = await harness.completedRun(composed, debate, gates);
    expect([seen.followUps, seen.repairs]).toEqual([1, 1]);

    const { original, repair } = await repairedPair(debate.runId);
    expect(original.call_site_key).toMatch(/^POST_COMPOSE_R9:EVALUATOR:/u);
    expect(original).toMatchObject({ outcome: "FAILED", reply_failure_class: "STRUCTURE" });
    expect(repair).toMatchObject({ outcome: "OK", model_id: "claude-haiku-5-5", reply_form: "STRUCTURE" });
    const rounds = (await database.pool.query<{ evaluator_artifact_ref: string; evaluator_call_site_key: string; evaluator_satisfied: boolean }>(
      `SELECT evaluator_artifact_ref::text, evaluator_call_site_key, evaluator_satisfied FROM serve.synthesis_round WHERE run_id=$1 ORDER BY round`,
      [debate.runId])).rows;
    expect(rounds[0]).toEqual({ evaluator_artifact_ref: original.raw_artifact_ref, evaluator_call_site_key: original.call_site_key,
      evaluator_satisfied: true });
    expect((await harness.servedAnswer(debate, result.answerId)).answer).not.toBeNull();
    expect((await readTerminalRecordedFacts(database.pool, debate.runId)).ledger.postComposeR9CallCount).toBeGreaterThanOrEqual(1);
  }, 600_000);

  it("(c) a judge leg's broken reply is repaired: the original AI stays the node's author, and the debate completes", async () => {
    const debate = await harness.admittedRun("lg-a-judge", { panelRefs: PANEL_REFS, depth: 1 });
    const { seen, override } = breakFirst("JUDGE", true);
    const gates = await harness.startGates({}, undefined, override);
    const composed = await harness.previewRunner(gates, "resend", { structureRepair: true });
    const result = await harness.completedRun(composed, debate, gates);
    expect([seen.followUps, seen.repairs]).toEqual([1, 1]);

    const { original, repair } = await repairedPair(debate.runId);
    expect(original.call_site_key).toMatch(/^JUDGE/u);
    expect(original).toMatchObject({ outcome: "FAILED", reply_failure_class: "STRUCTURE" });
    expect(original.model_id).not.toBe("claude-haiku-5-5");
    expect(repair).toMatchObject({ outcome: "OK", model_id: "claude-haiku-5-5", reply_form: "STRUCTURE" });
    // Review Focus 3: the node and its reduced judgement name the original AI's artifact, and the author maker is its maker.
    const authored = (await database.pool.query<{ provenance_ref: string; raw_artifact_ref: string; author_maker: string | null }>(
      `SELECT node.provenance_ref::text, judgement.raw_artifact_ref::text, judgement.disagreement->'panel'->>'authorMaker' AS author_maker
         FROM core.node AS node JOIN ledger.reduced_judgement AS judgement ON judgement.node_id = node.node_id
        WHERE node.run_id=$1 AND node.provenance_ref = $2::uuid`, [debate.runId, original.raw_artifact_ref])).rows;
    expect(authored.length).toBeGreaterThanOrEqual(1);
    for (const row of authored) {
      expect(row.raw_artifact_ref).toBe(original.raw_artifact_ref);
      expect(row.author_maker).toBe(original.maker);
    }
    expect((await database.pool.query(`SELECT 1 FROM core.node WHERE run_id=$1 AND provenance_ref=$2::uuid`,
      [debate.runId, repair.raw_artifact_ref])).rows).toEqual([]);
    expect((await harness.servedAnswer(debate, result.answerId)).answer).not.toBeNull();
  }, 600_000);

  // A run admitted while Haiku's gate was shut and none of its seats on it carries no_structure_repair on its receipt. Here the
  // Anthropic gate answers (it was opened again after Start): the run still never asks Haiku for a copy, because the route
  // reads the run's stored receipt, not the gate. The same AI is asked again first, as for every run. (a) above is the
  // control: the same route copies for a run without it, so the runner's login reads the receipt.
  it("(d) a run admitted with no structure repair: the same AI is asked again and mends the writer's reply; Haiku is never asked", async () => {
    const withoutHaiku = PANEL_REFS.filter((ref) => ref !== "preview:claude-haiku-5-5");
    const debate = await harness.admittedRun("lg-a-no-repair", { panelRefs: withoutHaiku, depth: 1, noStructureRepair: true });
    const { seen, override } = breakFirst("COMPOSE", false, "valid");
    const gates = await harness.startGates({}, undefined, override);
    const composed = await harness.previewRunner(gates, "resend", { structureRepair: true });
    const result = await harness.completedRun(composed, debate, gates);
    expect(seen.broken).not.toBeNull();
    expect([seen.followUps, seen.repairs]).toEqual([1, 0]);
    expect(gates.requests.filter((request) => request.model === "claude-haiku-5-5")).toEqual([]);

    // The writer's broken try, then the same AI's full re-ask, answered; no repair row at all.
    const rows = (await database.pool.query<{ call_site_key: string; outcome: string; actor_ref: string }>(
      `SELECT call_site_key, outcome, actor_ref FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL' ORDER BY sequence`,
      [debate.runId])).rows;
    expect(rows.filter((row) => row.call_site_key.startsWith("REPAIR:STRUCTURE:"))).toEqual([]);
    const writer = rows.filter((row) => /^COMPOSER:SYNTHESIZER:INITIAL:1$/u.test(row.call_site_key));
    expect(writer.map((row) => row.outcome)).toEqual(["FAILED", "OK"]);
    expect(new Set(writer.map((row) => row.actor_ref)).size).toBe(1);
    expect((await harness.servedAnswer(debate, result.answerId)).answer).not.toBeNull();

    // A later pass reads the same stored record: the receipt still says so, and a fresh reader (a new process) answers it.
    expect((await database.pool.query<{ refuses: boolean }>(
      `SELECT (envelope_basis -> 'no_structure_repair') = 'true'::jsonb AS refuses FROM core.run WHERE run_id=$1`, [debate.runId])).rows)
      .toEqual([{ refuses: true }]);
    expect(await runReceiptRefusesStructureRepair(database.pool)(debate.runId)).toBe(true);
  }, 600_000);

  // The same run, but the same AI's follow-up is broken in form too: where the copy would be asked it is not sent, and the call
  // ends as an unusable reply, as when the copy is unavailable; the caller's own backups take over and the debate goes on.
  it("(e) a run admitted with no structure repair, a panel reply and its follow-up both broken: no copy row, the call ends unusable", async () => {
    const withoutHaiku = PANEL_REFS.filter((ref) => ref !== "preview:claude-haiku-5-5");
    const debate = await harness.admittedRun("lg-a-no-repair-unusable", { panelRefs: withoutHaiku, depth: 1, noStructureRepair: true });
    const { seen, override } = breakFirst("PANEL", true);
    const gates = await harness.startGates({}, undefined, override);
    const composed = await harness.previewRunner(gates, "resend", { structureRepair: true });
    const result = await harness.completedRun(composed, debate, gates);
    expect(seen.broken).not.toBeNull();
    expect(seen.followUps).toBeGreaterThanOrEqual(1);
    expect(seen.repairs).toBe(0);
    expect(gates.requests.filter((request) => request.model === "claude-haiku-5-5")).toEqual([]);

    const rows = (await database.pool.query<{ call_site_key: string; outcome: string; actor_ref: string }>(
      `SELECT call_site_key, outcome, actor_ref FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL' ORDER BY sequence`,
      [debate.runId])).rows;
    expect(rows.filter((row) => row.call_site_key.startsWith("REPAIR:STRUCTURE:"))).toEqual([]);
    // The broken call's own sends (its first try and the same AI's follow-ups), every one FAILED: it ended unusable.
    const brokenKey = rows.find((row) => row.call_site_key.startsWith("PANEL:") && row.outcome === "FAILED")!.call_site_key;
    const brokenCall = rows.filter((row) => row.call_site_key === brokenKey);
    expect(brokenCall.length).toBe(1 + seen.followUps);
    expect(brokenCall.every((row) => row.outcome === "FAILED")).toBe(true);
    expect(new Set(brokenCall.map((row) => row.actor_ref)).size).toBe(1);
    // The debate went on without that grade, and its answer is served.
    expect((await harness.servedAnswer(debate, result.answerId)).answer).not.toBeNull();
  }, 600_000);
});

/* ------------------------------------------------------------------ a resumed run after the copy of a first reply */

/**
 * The first judge call's three sends, each broken in a way the next one cannot mend: its first reply wraps one number where the form
 * asks for the number itself (code reads it and plans the short follow-up), the short follow-up's answer is no object (the full re-ask
 * goes out as the judge call's third send), and the full re-ask's send fails (`lastSend`). The copy then copies the first reply. Every
 * other request gets the contract's valid reply.
 */
function firstJudgeLosesItsLastSend(lastSend: "vendorError" | "unbilled") {
  const seen: { fence: string | null; valid: string | null; broken: string | null; followUps: number; repairs: number; copied: string | null } =
    { fence: null, valid: null, broken: null, followUps: 0, repairs: 0, copied: null };
  const override = (request: GateRequest, chat: string): GateOverride | null => {
    let contractId: string | null = null;
    let fence: string | null = null;
    try {
      contractId = readFramedMaterial(wirePacket(chat)).contractId;
      fence = readPromptFrame(wirePacket(chat) as PromptPacket).fence;
    } catch { contractId = null; }
    if (contractId === STRUCTURE_REPAIR_CONTRACT_ID) {
      seen.repairs += 1;
      seen.copied = readFramedMaterial(wirePacket(chat)).fields.find((field) => field.name === "broken_reply")?.content ?? null;
      return { content: seen.valid! };
    }
    if (seen.broken !== null && fence !== null && fence === seen.fence) {
      seen.followUps += 1;
      if (seen.followUps === 1) return { content: "I keep my earlier answer." };
      return lastSend === "vendorError" ? { vendorStatus: 502 } : { unbilled: true };
    }
    if (seen.broken !== null || request.kind !== "JUDGE" || request.provider !== "deepinfra") return null;
    seen.valid = validReplyFor("JUDGE", chat);
    const valid = JSON.parse(seen.valid) as { evidence: { quality: number } };
    seen.broken = JSON.stringify({ ...valid, evidence: { ...valid.evidence, quality: { value: valid.evidence.quality } } });
    seen.fence = fence;
    return { content: seen.broken };
  };
  return { seen, override };
}

describe("a run resumed after a judge call's last send got no reply and the copy answered it", () => {
  const PREVIEW_RUNNER = { structureRepair: true, callConcurrency: OWNER_CALL_CONCURRENCY, resilience: RUN_RESILIENCE } as const;

  it.each(["vendorError", "unbilled"] as const)("%s: the site reads answered, and the run claimed again finishes", async (lastSend) => {
    const debate = await harness.admittedRun(`lg-a-resumed-${lastSend}`, { panelRefs: PANEL_REFS, depth: 1 });
    const { seen, override } = firstJudgeLosesItsLastSend(lastSend);
    // The first copy is lost at its first call after the copy answered (the keep-alive's time limit, as a lost claim ends it).
    const abort = new AbortController();
    const gates = await harness.startGates({}, undefined, (request, chat) => {
      if (!abort.signal.aborted && request.kind !== "PROBE" && seen.repairs > 0) abort.abort();
      return override(request, chat);
    });
    const first = await harness.previewRunner(gates, "resend", PREVIEW_RUNNER);
    const ended = await first.runner.executeWorkItem(debate.workItemId, { executionLimitMs: 3_600_000, signal: abort.signal })
      .then((result) => result, (error: unknown) => error);
    expect(ended, "the first copy was lost").toMatchObject({ code: "RUNNER_TIME_LIMIT_REACHED" });
    for (const until = Date.now() + 30_000; !gates.arrivals.every((arrival) => arrival.answeredAt !== null);) {
      if (Date.now() > until) throw new Error("test: the lost copy's calls did not settle within 30 s");
      await new Promise((resolve) => { setTimeout(resolve, 100); });
    }
    expect([seen.repairs, seen.copied]).toEqual([1, seen.broken]);
    // The judge site's sends: its first reply and the short follow-up refused, then the full re-ask with no reply; the copy after them.
    const rows = (await database.pool.query<{ call_site_key: string; outcome: string; raw_artifact_ref: string | null }>(
      `SELECT entry.call_site_key, entry.outcome, entry.raw_artifact_ref::text FROM ledger.ledger_entry AS entry
        WHERE entry.run_id=$1 AND entry.action_kind='MODEL_CALL' ORDER BY entry.sequence`, [debate.runId])).rows;
    const repairAt = rows.findIndex((row) => row.call_site_key.startsWith("REPAIR:STRUCTURE:"));
    const site = rows[repairAt]!.call_site_key.slice("REPAIR:STRUCTURE:".length);
    const sends = rows.slice(0, repairAt).filter((row) => row.call_site_key === site);
    expect(sends.filter((row) => row.outcome !== "REFUSED")).toHaveLength(lastSend === "vendorError" ? 3 : 2);
    // A vendor's error keeps its body as the send's artifact (a FAILED row); an unbilled refusal and its resend get none.
    expect(sends.at(-1)!).toMatchObject(lastSend === "vendorError" ? { outcome: "FAILED" } : { outcome: "REFUSED", raw_artifact_ref: null });
    const lostAtSequence = Number((await database.pool.query<{ s: string }>(
      `SELECT coalesce(max(sequence), 0)::text AS s FROM ledger.ledger_entry WHERE run_id=$1`, [debate.runId])).rows[0]!.s);
    await database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`,
      [debate.workItemId]);
    const second = await harness.previewRunner(gates, "resend", PREVIEW_RUNNER);
    const outcome = await second.runner.executeWorkItem(debate.workItemId).then((result) => result, (error: unknown) => error);
    expect(outcome, "the second copy finished the debate").toMatchObject({ kind: "COMPLETED" });
    // The copied answer was replayed from the record: the second copy sent nothing at that site, nor another copy.
    expect((await database.pool.query(`SELECT 1 FROM ledger.ledger_entry WHERE run_id=$1 AND sequence > $2 AND call_site_key IN ($3, $4)`,
      [debate.runId, lostAtSequence, site, `REPAIR:STRUCTURE:${site}`])).rows).toEqual([]);
    const { answer, workItem } = await harness.servedAnswer(debate, (outcome as { answerId: string }).answerId);
    expect(answer).not.toBeNull();
    expect(workItem).toEqual({ state: "DONE", terminal_reason: null });
  }, 600_000);
});
