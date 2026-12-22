// A debate may start while one of its plan's models does not answer its health check, as long as the models that do
// answer are of at least two different makers (the company that made the model, not the one that serves it). The model
// that did not answer sits out that debate, whatever the reason (a billed failure, a wrong model, a busy one), exactly as
// a busy one already did: it is in no seat, no pinned role, and no gate's estimate. With fewer than two makers answering,
// Start is refused as before. Everything here is the shipped preview ask path: the reviewed targets, the guarded fetch
// over one port per gate, the discovery resolver with the preview round main.ts passes, and evaluateAskAdmission. Only the
// gates' answers, the probe store and the clock are fakes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { evaluateAskAdmission, type RunCreationSettings } from "@debateai/api";
import { NO_STRUCTURE_REPAIR_RECEIPT_MEMBER } from "@debateai/budget";
import type { AskRequest } from "@debateai/contract";
import type { ProviderProbeRecord } from "@debateai/db";
import {
  createPreviewGuardedFetch,
  parsePreviewProviderTestConfig,
  parseProviderDiscoveryTargets,
  previewModelRow,
  previewProbeControls,
  previewTargetJsonRow,
  PreviewGateUnavailable,
  PreviewVendorRefusedUnbilled,
  PREVIEW_REVIEWED_PROVIDER_REFS,
  type PreviewBudgetPort,
  type PreviewGateRemaining,
  type PreviewProviderTestConfig
} from "@debateai/providers";
import { computeStructuralCeilingBasis } from "@debateai/register";
import type { RotatedRoles } from "@debateai/scorecard";
import { createProviderDiscoveryResolver, type ProviderDiscoveryProbeStore } from "../../apps/api/src/provider-discovery.js";
import type { PreviewBudgetGateSettings } from "../../apps/api/src/preview-budget-estimate.js";
import { runSettingsClassOfAsk } from "../../apps/api/src/ask-room.js";
import { testReleaseKey } from "../support/releaseKey.js";
import { NEW_GRADING_RUN_SETTINGS } from "../support/newGradingSettings.js";

const GLM = "zai-org/GLM-5.3-Flash";
const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const MIMO = "XiaomiMiMo/MiMo-V2.6-Pro";
const HAIKU = "claude-haiku-5-5";
const LUNA = "openai/gpt-6-luna";
const FREE = Object.freeze([GLM, DEEPSEEK]);
/** Four makers: Z.AI, DeepSeek, Xiaomi and Anthropic (Haiku, the only Anthropic model of the line-up). */
const PREMIUM = Object.freeze([GLM, DEEPSEEK, MIMO, HAIKU]);
const PREVIEW = parsePreviewProviderTestConfig(JSON.stringify({
  deployment: "v3-preview", free_model_ids: FREE, premium_model_ids: PREMIUM,
  requested_thinking_level: "high", budget_socket: "/run/debateai-v3-preview/provider-budget.sock",
  anthropic_budget_socket: "/run/debateai-v3-preview/anthropic-budget.sock", scope_id: "preview-two-makers-fixture"
})) as PreviewProviderTestConfig;
const configured = (providerRef: string) => {
  const row = previewModelRow(previewTargetJsonRow(providerRef).model)!;
  return { providerRef, maker: row.maker, adapterKind: row.adapterKind };
};
const CONFIGURED = PREVIEW_REVIEWED_PROVIDER_REFS.map(configured);
const TARGETS = parseProviderDiscoveryTargets(JSON.stringify(PREVIEW_REVIEWED_PROVIDER_REFS.map(previewTargetJsonRow)), CONFIGURED);
const MAKER = Object.freeze(Object.fromEntries(TARGETS.map((target) => [target.model, target.maker])));
const ASK = Object.freeze({
  question_line: "Should cities price congestion on central roads?", risk_tier: "casual", tier_source: "ASKER",
  tier_provenance_ref: "asker-declaration:two-makers", composition_budget_tier: "high", plan_tier: "premium",
  depth_params: { depth: 2 }, decision_scope: "two makers test", as_of: "2026-12-08T00:00:00.000Z",
  steering_presets: [], steering_annotations: []
});
const askOn = (planTier: "free" | "premium") => ({ ...ASK, plan_tier: planTier }) as unknown as AskRequest;
const CEILING_TERMS = Object.freeze({ judgeMaxAttempts: 3, organMaxAttempts: 3, maxRecompose: 1, maxCooldownHoldsPerRun: 2,
  finalRetryAttempts: 1, branchingFactor: 2, compositionSegmentCap: 4, fixedOrgansPerComposition: 6, reviewerCallsPerNode: 1,
  synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, maxDepth: 5 });
const NOW = Date.parse("2026-12-08T10:00:00.000Z");

/**
 * What a gate answers for one request: the vendor's OK, the gate's proof of an unbilled refusal (busy), a billed 500, or
 * an OK that names another model (a wrong model).
 */
type GateStep = "OK" | "UNBILLED" | "BILLED_500" | "WRONG_MODEL" | "GATE_HALTED";

/** One port per gate; each request's model takes the next step of its script (OK once spent). Every request is recorded. */
function gates(scripts: Readonly<Record<string, readonly GateStep[]>> = {}) {
  const sent: string[] = [];
  const queues = new Map<string, GateStep[]>(Object.entries(scripts).map(([model, steps]) => [model, [...steps]]));
  const port = (provider: "deepinfra" | "anthropic" | "nanogpt"): PreviewBudgetPort => ({
    execute: async (execution) => {
      const model = (JSON.parse(execution.requestBody) as { model: string }).model;
      sent.push(model);
      const step = queues.get(model)?.shift() ?? "OK";
      if (step === "UNBILLED") throw new PreviewVendorRefusedUnbilled();
      if (step === "GATE_HALTED") throw new PreviewGateUnavailable();
      if (step === "BILLED_500") return { status: 500, body: JSON.stringify({ error: { message: "vendor internal error" } }) };
      const echoed = step === "WRONG_MODEL" ? "another/model" : model;
      return { status: 200, body: provider === "anthropic"
        ? JSON.stringify({ id: "msg_two_makers", type: "message", role: "assistant", model: echoed, content: [{ type: "text", text: "OK" }],
          stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 2 } })
        : JSON.stringify({ id: "two-makers", model: echoed, choices: [{ message: { role: "assistant", content: "OK" }, finish_reason: "stop" }] }) };
    }
  });
  const fetchImplementation = createPreviewGuardedFetch({ deepinfra: port("deepinfra"), anthropic: port("anthropic"),
    nanogpt: port("nanogpt") });
  return { sent, fetchImplementation };
}

/** The probe rows, in memory. */
function probeStore() {
  const written: ProviderProbeRecord[] = [];
  const store: ProviderDiscoveryProbeStore = {
    readLatest: async () => [],
    record: async (row) => { written.push(row); }
  };
  return { store, written };
}

function resolverOver(gate: ReturnType<typeof gates>, probes: ReturnType<typeof probeStore>) {
  return createProviderDiscoveryResolver({
    configuredProviders: CONFIGURED, targets: TARGETS, probes: probes.store, probeFreshnessMs: 600_000, probeTimeoutMs: 10_000,
    probeControlsFor: previewProbeControls, fetchImplementation: gate.fetchImplementation, clock: () => new Date(NOW), previewRound: true
  });
}

/** What the Anthropic gate says when asked what is left (`reads` counts the asks); "unwired": the API has no port for it. */
type AnthropicGate = { state: "active" | "halted" | "closed" | "unwired"; reads?: number };

/** The gate's "what is left today": plenty of room, with the models it has switched on. */
function remaining(enabledModels: readonly string[]): PreviewGateRemaining {
  return Object.freeze({ state: "active", windowOpen: true, remainingNanoUsd: 100_000_000_000n, remainingCalls: 100_000,
    maxConcurrentCalls: 10, largestReservationNanoUsd: 214_016_000n, enabledModels });
}

/**
 * The ask path as main.ts composes it on the preview, with the role rotation row ON unless `rotation` is false. `enabled`
 * is what the gates have switched on: a model left off there refuses any debate whose estimate would price a call of it,
 * so an admission with the sat-out model switched off proves the estimate priced only the models that answered.
 */
function askSettings(resolveDiscoveredPanel: RunCreationSettings["resolveDiscoveredPanel"],
  options: Readonly<{ rotation?: boolean; enabled?: readonly string[]; repair?: true; anthropic?: AnthropicGate }> = {}): RunCreationSettings {
  const enabled = options.enabled ?? PREMIUM;
  const anthropic = options.anthropic ?? { state: "active" };
  const budgetGate = Object.freeze({
    remaining: { deepinfra: async () => remaining(enabled.filter((model) => model !== HAIKU)),
      ...(anthropic.state === "unwired" ? {} : { anthropic: async () => {
        anthropic.reads = (anthropic.reads ?? 0) + 1;
        const open = remaining(enabled.filter((model) => model === HAIKU));
        return anthropic.state === "closed" ? { ...open, windowOpen: false }
          : anthropic.state === "halted" ? { ...open, state: "halted" as const } : open;
      } }) },
    // As the preview's settings: Claude Haiku copies broken replies when the declared targets name it.
    ...(options.repair === true ? { structureRepairModel: HAIKU } : {}),
    roleModels: { answerWriter: GLM, answerChecker: DEEPSEEK, storyteller: GLM, storyChecker: DEEPSEEK },
    roleProviderRefs: ["preview:fixture-a", "preview:deepseek-v4-1-flash-1017"],
    storyRounds: 2,
    callOutputTokens: { debate: 8192, storyteller: 12_000, storytellerRetry: 24_000, storyChecker: 8192 },
    askProbeModelIds: [],
    maxCooldownHoldsPerRun: 2,
    readUnfinishedRuns: async () => [],
    termsForVersion: async () => { throw new Error("FIXTURE_HAS_NO_UNFINISHED_DEBATES"); }
  }) as PreviewBudgetGateSettings;
  return {
    previewProviderTestConfig: PREVIEW, previewBudgetGate: budgetGate,
    strangerSampleRate: 0, releaseKey: testReleaseKey(12), registerVersion: 12, batteryVersion: "two-makers",
    settlementWatchHandle: "watch:two-makers",
    resolveDiscoveredPanel,
    resolveEnvelopeBasis: async ({ depthParams, panelSize, backupSequencesProvisioned }) =>
      computeStructuralCeilingBasis({ ...CEILING_TERMS, panelSize, depth: Number(depthParams.depth), backupSequencesProvisioned }),
    ...NEW_GRADING_RUN_SETTINGS,
    resolveRisk: (effectiveRiskTier, tierSource, tierProvenanceRef) => ({ effectiveRiskTier, tierSource, tierProvenanceRef }),
    ...(options.rotation === false ? {} : { roleRotation: { readCounts: async () => ({}) } })
  } as RunCreationSettings;
}

const refused = (promise: Promise<unknown>) => promise.then(() => { throw new Error("the ask was admitted"); }, (caught: unknown) => caught);
const count = (sent: readonly string[], model: string) => sent.filter((entry) => entry === model).length;
const pinnedRoles = (pin: RotatedRoles) => [pin.answerWriter, pin.answerChecker, pin.storyteller, pin.storyChecker, pin.opener];

/** The operator lines the admission wrote for a model that sat out. */
function satOutLines(spy: ReturnType<typeof vi.spyOn>): readonly Record<string, unknown>[] {
  return spy.mock.calls.flatMap((call: unknown[]) => {
    if (typeof call[0] !== "string") return [];
    try {
      const line = JSON.parse(call[0]) as Record<string, unknown>;
      return line.event === "api.ask.plan_model_sat_out" ? [line] : [];
    } catch {
      return [];
    }
  });
}

afterEach(() => { vi.restoreAllMocks(); });

describe("Start goes ahead while the plan's models of two makers or more answer", () => {
  it.each([
    ["a billed failure", "BILLED_500", "PROVIDER_PROBE_HTTP_500"],
    ["a reply that names another model", "WRONG_MODEL", "PROVIDER_PROBE_MODEL_MISMATCH"],
    ["a busy model (an unbilled refusal)", "UNBILLED", "PROVIDER_PROBE_UNBILLED_REFUSAL"]
  ] as const)("one plan model missing for %s: accepted, the model sits out of every seat, role and estimate", async (_why, step, code) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const gate = gates({ [MIMO]: [step, "OK"] });
    const probes = probeStore();
    // MiMo is switched off on its gate: the estimate would refuse the debate had it priced a single MiMo call.
    const admitted = await evaluateAskAdmission(askSettings(resolverOver(gate, probes), { enabled: [GLM, DEEPSEEK, HAIKU] }), askOn("premium"));
    const left = [GLM, DEEPSEEK, HAIKU];
    expect(admitted.discoveredPanel.map((member) => member.model_id)).toEqual(left);
    expect(admitted.envelopeBasis).toMatchObject({ panel_size: 3 });
    // Every pinned role, the opener included, is one of the models that answered; the checker is never the writer's maker.
    const pin = admitted.roleRotation!;
    for (const role of pinnedRoles(pin)) expect(left).toContain(role.modelId);
    expect([...pin.eligibleModelIds].sort()).toEqual([...left].sort());
    expect(pin.answerChecker.maker).not.toBe(pin.answerWriter.maker);
    expect(pin.storyChecker.maker).not.toBe(pin.storyteller.maker);
    // One check per model, no resend at Start.
    expect(count(gate.sent, MIMO)).toBe(1);
    expect(probes.written.find((row) => row.providerRef === "preview:mimo-v2-6-pro")).toMatchObject({ state: "ABSENT", failureCode: code });
    // The team's count: one line, with the event, the model and its check's failure code, and what was left.
    expect(satOutLines(errors)).toEqual([{
      event: "api.ask.plan_model_sat_out", code: "PLAN_MODEL_SAT_OUT", planTier: "premium", registerVersion: 12,
      satOut: [{ modelId: MIMO, failureCode: code }], modelsLeft: 3, makersLeft: 3
    }]);
  });

  it("the missing model is the only one of its maker (Haiku, every seat's only Anthropic member): accepted with three makers", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const gate = gates({ [HAIKU]: ["BILLED_500"] });
    // The Anthropic gate has Haiku switched off: no part of the debate is priced or asked there.
    const admitted = await evaluateAskAdmission(askSettings(resolverOver(gate, probeStore()), { enabled: [GLM, DEEPSEEK, MIMO] }), askOn("premium"));
    expect(admitted.discoveredPanel.map((member) => member.model_id)).toEqual([GLM, DEEPSEEK, MIMO]);
    // No seat and no role is Anthropic's: Haiku's maker is gone from the debate, and every seat is filled from the other three.
    expect(admitted.discoveredPanel.some((member) => member.maker === "Anthropic")).toBe(false);
    const pin = admitted.roleRotation!;
    for (const role of pinnedRoles(pin)) expect(role.maker).not.toBe("Anthropic");
    expect(new Set(pin.eligibleModelIds.map((model) => MAKER[model])).size).toBe(3);
    expect(pin.answerChecker.maker).not.toBe(pin.answerWriter.maker);
    expect(pin.storyChecker.maker).not.toBe(pin.storyteller.maker);
  });

  it("two models missing, two makers left: accepted with the two", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const gate = gates({ [MIMO]: ["BILLED_500"], [HAIKU]: ["UNBILLED"] });
    const admitted = await evaluateAskAdmission(askSettings(resolverOver(gate, probeStore()), { enabled: [GLM, DEEPSEEK] }), askOn("premium"));
    expect(admitted.discoveredPanel.map((member) => member.model_id)).toEqual([GLM, DEEPSEEK]);
    const pin = admitted.roleRotation!;
    expect([pin.answerWriter.modelId, pin.answerChecker.modelId].sort()).toEqual([GLM, DEEPSEEK].sort());
    expect([pin.storyteller.modelId, pin.storyChecker.modelId].sort()).toEqual([GLM, DEEPSEEK].sort());
  });
});

describe("Start is refused as before with fewer than two makers answering, or without a rotation pin", () => {
  it("Free with one of its two makers missing: refused (GLM's two refs are one maker)", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const gate = gates({ [DEEPSEEK]: ["BILLED_500"] });
    expect(await refused(evaluateAskAdmission(askSettings(resolverOver(gate, probeStore())), askOn("free"))))
      .toMatchObject({ name: "AskRefusal", code: "ASK_PLAN_TIER_MODEL_UNAVAILABLE" });
    expect(satOutLines(errors)).toEqual([]);
  });

  it("Premium with three of its four makers missing: refused", async () => {
    const gate = gates({ [DEEPSEEK]: ["BILLED_500"], [MIMO]: ["UNBILLED"], [HAIKU]: ["WRONG_MODEL"] });
    expect(await refused(evaluateAskAdmission(askSettings(resolverOver(gate, probeStore())), askOn("premium"))))
      .toMatchObject({ name: "AskRefusal", code: "ASK_PLAN_TIER_MODEL_UNAVAILABLE" });
  });

  it("without a rotation pin a missing model still refuses: the sealed answer roles could name it", async () => {
    const gate = gates({ [MIMO]: ["BILLED_500"] });
    expect(await refused(evaluateAskAdmission(askSettings(resolverOver(gate, probeStore()), { rotation: false }), askOn("premium"))))
      .toMatchObject({ name: "AskRefusal", code: "ASK_PLAN_TIER_MODEL_UNAVAILABLE" });
  });

  it("without the preview's own probe round (no busy list), a missing model still refuses", async () => {
    const member = (model: string) => {
      const target = TARGETS.find((entry) => entry.model === model)!;
      return Object.freeze({ provider_ref: target.providerRef, maker: target.maker, model_id: model,
        probe_evidence_ref: `probe:${target.providerRef}`, probed_at: "2026-12-08T10:00:00.000Z" });
    };
    const plainPanel = async () => Object.freeze([member(GLM), member(DEEPSEEK), member(HAIKU)]);
    expect(await refused(evaluateAskAdmission(askSettings(plainPanel), askOn("premium"))))
      .toMatchObject({ name: "AskRefusal", code: "ASK_PLAN_TIER_MODEL_UNAVAILABLE" });
  });
});

describe("what the round reports, and the estimate shown before Start", () => {
  it("the round keeps each missing model's failure code beside the panel, unseen when the panel is read or sent", async () => {
    const gate = gates({ [MIMO]: ["BILLED_500"], [HAIKU]: ["UNBILLED"] });
    const panel = await resolverOver(gate, probeStore())(PREMIUM);
    expect(panel.map((member) => member.model_id)).toEqual([GLM, GLM, DEEPSEEK]);
    expect(panel.absentFailureCodes).toEqual({ [MIMO]: "PROVIDER_PROBE_HTTP_500", [HAIKU]: "PROVIDER_PROBE_UNBILLED_REFUSAL" });
    expect(panel.busyModelIds).toEqual([HAIKU]);
    expect(Object.keys(panel)).toEqual(["0", "1", "2"]);
    expect(JSON.stringify(panel)).not.toContain("absentFailureCodes");
    // A model nobody seats is not asked about at all.
    expect(count(gate.sent, LUNA)).toBe(0);
  });

  it("the quota estimate before Start and the room's check count the plan's whole line-up, so a model that sits out never lowers them", () => {
    // The room's class is read before any check is sent, from the line-up alone; its sample takes only finished debates that
    // ran with that many models, so a debate that started with fewer is never part of it.
    expect(runSettingsClassOfAsk(askOn("premium"), PREVIEW).makerCount).toBe(PREMIUM.length);
    expect(runSettingsClassOfAsk(askOn("free"), PREVIEW).makerCount).toBe(FREE.length);
  });
});

/**
 * Claude Haiku copies broken replies (the structure-repair model). When its gate is shut at Start and none of the debate's
 * seats is on that gate, the debate starts all the same: its receipt says it sends no repair call for its whole life, so the
 * estimate neither reserves nor asks that gate. With the gate open nothing changes.
 */
describe("a shut repair gate that only repair copies would use never refuses Start", () => {
  const noRepair = (basis: Readonly<Record<string, unknown>>) => basis[NO_STRUCTURE_REPAIR_RECEIPT_MEMBER];

  it("Haiku's gate halted at Start: Haiku sits out, the debate is admitted, its receipt says no repair, the gate is asked once only", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const anthropic: AnthropicGate = { state: "halted" };
    const probes = probeStore();
    const admitted = await evaluateAskAdmission(askSettings(resolverOver(gates({ [HAIKU]: ["GATE_HALTED"] }), probes),
      { repair: true, anthropic }), askOn("premium"));
    expect(admitted.discoveredPanel.map((member) => member.model_id)).toEqual([GLM, DEEPSEEK, MIMO]);
    expect(probes.written.find((row) => row.providerRef === "preview:claude-haiku-5-5"))
      .toMatchObject({ state: "ABSENT", failureCode: "PROVIDER_PROBE_GATE_UNAVAILABLE" });
    expect(noRepair(admitted.envelopeBasis)).toBe(true);
    // Once, for the choice; the estimate does not need that gate, or its halted state would have refused the debate.
    expect(anthropic.reads).toBe(1);
  });

  it.each([["its window closed", "closed"], ["not wired on this API", "unwired"]] as const)(
    "Haiku's gate %s, Haiku sat out for a billed failure: admitted with no repair", async (_why, state) => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const admitted = await evaluateAskAdmission(askSettings(resolverOver(gates({ [HAIKU]: ["BILLED_500"] }), probeStore()),
        { repair: true, anthropic: { state } }), askOn("premium"));
      expect(admitted.discoveredPanel.map((member) => member.model_id)).toEqual([GLM, DEEPSEEK, MIMO]);
      expect(noRepair(admitted.envelopeBasis)).toBe(true);
    });

  it("Haiku's gate open, Haiku sat out: exactly as before, the gate is reserved for the copies and the receipt has no such member", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const anthropic: AnthropicGate = { state: "active" };
    const admitted = await evaluateAskAdmission(askSettings(resolverOver(gates({ [HAIKU]: ["BILLED_500"] }), probeStore()),
      { repair: true, anthropic }), askOn("premium"));
    expect(admitted.discoveredPanel.map((member) => member.model_id)).toEqual([GLM, DEEPSEEK, MIMO]);
    expect(Object.hasOwn(admitted.envelopeBasis, NO_STRUCTURE_REPAIR_RECEIPT_MEMBER)).toBe(false);
    // Once for the choice, once by the estimate, which holds the Anthropic gate for Haiku's copies.
    expect(anthropic.reads).toBe(2);
    // The receipt is the one admission mints without the rule.
    const plain = await evaluateAskAdmission(askSettings(resolverOver(gates({ [HAIKU]: ["BILLED_500"] }), probeStore()),
      { repair: true }), askOn("premium"));
    expect(admitted.envelopeBasis).toEqual(plain.envelopeBasis);
  });

  it("Haiku seated while its gate reports halted: the rule does not apply (a seat is on that gate), refused as today", async () => {
    const anthropic: AnthropicGate = { state: "halted" };
    expect(await refused(evaluateAskAdmission(askSettings(resolverOver(gates(), probeStore()), { repair: true, anthropic }), askOn("premium"))))
      .toMatchObject({ name: "AskRefusal", code: "ASK_MODEL_CANDIDATE_UNAVAILABLE" });
  });

  it("no repair model in the settings: nothing is asked and nothing is written", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const anthropic: AnthropicGate = { state: "halted" };
    const admitted = await evaluateAskAdmission(askSettings(resolverOver(gates({ [HAIKU]: ["GATE_HALTED"] }), probeStore()), { anthropic }),
      askOn("premium"));
    expect(Object.hasOwn(admitted.envelopeBasis, NO_STRUCTURE_REPAIR_RECEIPT_MEMBER)).toBe(false);
    expect(anthropic.reads ?? 0).toBe(0);
  });
});
