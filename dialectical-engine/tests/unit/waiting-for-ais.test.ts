/**
 * When the AIs a waiting debate or dig needs count as reachable again (apps/api/src/waiting-for-ais.ts, migration 0294), found without asking
 * any AI: whether the gates clear their own counts (where one does not, nobody waits for AIs), what each gate has counted, what the last checks
 * said and how long an AI has been away, and which start is only a try.
 * The start itself is proven on a real database in tests/integration/waiting-for-ais-0294.test.ts. Made-up gates and checks.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiscoveredPanelMember, ProviderProbeRecord } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { PROVIDER_PROBE_GATE_UNAVAILABLE, PROVIDER_PROBE_UNBILLED_REFUSAL, previewModelRow, type PreviewGateRemaining, type PreviewGateState } from "@debateai/providers";
import { computeStructuralCeilingBasis, debateShapePolicyStartValues, debateShapeStartStepStartValues, engineVersionPolicyStartValues,
  lengthGuidancePolicyStartValues } from "@debateai/register";
import { askShapesForPanel } from "../../apps/api/src/debate-shape-ask.js";
import { engineForAsk } from "../../apps/api/src/engine-ask.js";
import { lengthGuidanceForAsk } from "../../apps/api/src/length-guidance-ask.js";
import type { PreviewBudgetGateSettings } from "../../apps/api/src/preview-budget-estimate.js";
import { createWaitingAis, WAITING_AIS_RULES, WAITING_PANEL_EVIDENCE, type WaitingAisRun } from "../../apps/api/src/waiting-for-ais.js";

const GLM = "zai-org/GLM-5.3-Flash";
const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const HAIKU = "claude-haiku-5-5";
const [OPEN_GATE, OTHER_GATE] = [previewModelRow(GLM)!.provider, previewModelRow(HAIKU)!.provider];
const TERMS = Object.freeze({ judgeMaxAttempts: 3, organMaxAttempts: 3, maxRecompose: 1, maxCooldownHoldsPerRun: 1, finalRetryAttempts: 1, branchingFactor: 2,
  compositionSegmentCap: 4, fixedOrgansPerComposition: 6, reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, maxDepth: 5 });
const length = lengthGuidanceForAsk(lengthGuidancePolicyStartValues(), { depth: 1, answerLength: "standard" }, "free");
const RECEIPT = computeStructuralCeilingBasis({ ...TERMS, panelSize: 2, depth: 1, backupSequencesProvisioned: 0, ...(length === null ? {} : { length }),
  engine: engineForAsk({ policy: engineVersionPolicyStartValues(), length, makers: 2, mapOpening: false }) });
/** A debate its person started on one company's AIs. */
const ONE_COMPANY = computeStructuralCeilingBasis({ ...TERMS, panelSize: 2, depth: 1, backupSequencesProvisioned: 0, oneCompany: true, ...(length === null ? {} : { length }),
  engine: engineForAsk({ policy: engineVersionPolicyStartValues(), length, makers: 2, mapOpening: false }),
  shapeV2: askShapesForPanel({ ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() },
    { depth: 1, depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" }, "free", 1, { paths: 2, pathsSource: "MENU" }, true).shapeV2! });
const MINUTE = 60_000;

/** A site with these AIs, every gate open and nothing counted; each member of `site` can be changed between two looks. */
function arrange(models: readonly string[] = [GLM, DEEPSEEK]) {
  const site = { now: new Date("2026-12-01T10:00:00.000Z"), unreachable: false, dayLeft: true, stateReads: 0, roomReads: 0,
    clears: true, gates: new Map<string, Partial<PreviewGateState> & { count?: number; posts?: number; down?: true; clears?: boolean }>(),
    checks: new Map<string, ProviderProbeRecord>(), awaySince: new Map<string, Date>() };
  const addresses = models.map((model) => ({ providerRef: `at:${model}`, maker: previewModelRow(model)!.maker, model }));
  const stateOf = (gate: string) => async (): Promise<PreviewGateState> => {
    site.stateReads += 1;
    const { count = 0, posts = 0, down, clears = site.clears, ...rest } = site.gates.get(gate) ?? {};
    if (site.unreachable || down === true) throw new TypedDomainError("PREVIEW_GATE_UNREACHABLE", "test");
    return { provider: gate, state: "active", reason: null, haltedAt: null, activatedAt: null, openUntilUtc: null, windowOpen: true, today: "2026-12-01",
      enabledModels: models, halts: [], haltsTotal: 0, haltEntry: null, reopens: [], serverCommand: "none",
      reopen: { offered: false, allowedNow: false, refusal: null, usedToday: 0, dayLimit: 0 },
      counts: { today_posts: posts, max_paid_posts_per_day: 10, unsent_streak: count } as unknown as PreviewGateState["counts"],
      ...(clears ? { trials: { clearsFrom: 1 } as unknown as NonNullable<PreviewGateState["trials"]> } : {}), ...rest };
  };
  const terms = Object.freeze({ roleModels: { answerWriter: GLM, answerChecker: DEEPSEEK, storyteller: GLM, storyChecker: DEEPSEEK }, roleProviderRefs: [], storyRounds: 2,
    callOutputTokens: { debate: 8192, storyteller: 32_768, storytellerRetry: 65_536, storyChecker: 8192 }, maxCooldownHoldsPerRun: 1 });
  const remaining = async (): Promise<PreviewGateRemaining> => {
    site.roomReads += 1;
    return { state: "active", windowOpen: true, remainingNanoUsd: site.dayLeft ? 10n ** 15n : 0n, remainingCalls: site.dayLeft ? 10_000_000 : 0,
      maxConcurrentCalls: 0, largestReservationNanoUsd: 0n, enabledModels: models };
  };
  const room: PreviewBudgetGateSettings = Object.freeze({ ...terms, askProbeModelIds: [], readUnfinishedRuns: async () => [], termsForVersion: async () => terms,
    remaining: { [OPEN_GATE]: remaining, [OTHER_GATE]: remaining } });
  const names = new Set([OPEN_GATE, OTHER_GATE, ...models.map((model) => previewModelRow(model)!.provider)]);
  const ais = createWaitingAis({ addresses, gates: Object.fromEntries([...names].map((gate) => [gate, { state: stateOf(gate) }])),
    readLatest: async (refs) => [...site.checks.values()].filter((row) => refs.includes(row.providerRef)),
    readAbsentSince: async (ref) => site.awaySince.get(ref) ?? null, clock: () => site.now });
  const panel = ais.lineUp(models);
  const run = (extra: Partial<WaitingAisRun> = {}): WaitingAisRun => ({ panel, receipt: RECEIPT, storyTier: "low", rotated: false, ...extra });
  const check = (model: string, state: "HEALTHY" | "ABSENT", at: Date = site.now, failureCode = "PROVIDER_PROBE_TIMED_OUT"): void => {
    if (state === "HEALTHY") site.awaySince.delete(`at:${model}`);
    else if (!site.awaySince.has(`at:${model}`)) site.awaySince.set(`at:${model}`, at);
    site.checks.set(model, { probeEvidenceRef: "probe", providerRef: `at:${model}`, maker: previewModelRow(model)!.maker, state, modelId: state === "HEALTHY" ? model : null,
      failureCode: state === "HEALTHY" ? null : failureCode, probedAt: at });
  };
  const later = (ms: number): void => { site.now = new Date(site.now.getTime() + ms); };
  const look = (which: WaitingAisRun = run()) => ais.pass(room).standing(which);
  return { site, ais, room, panel, run, check, later, look };
}

describe("a waiting debate that names an AI whose company the Provider Register does not list", () => {
  const QWEN = "Qwen/Qwen3.8-Flash", NANOGPT = "openai/gpt-6-luna";
  it("goes on with its others, however well that AI answered last; with too few others this release cannot run it", async () => {
    const { ais, look, run, check } = arrange([GLM, DEEPSEEK, HAIKU, QWEN, NANOGPT]);
    for (const model of [GLM, DEEPSEEK, HAIKU, QWEN, NANOGPT]) check(model, "HEALTHY");
    const panelOf = (...models: readonly string[]): readonly DiscoveredPanelMember[] => models.map((model) => ({ provider_ref: `at:${model}`,
      maker: previewModelRow(model)!.maker, model_id: model, probe_evidence_ref: "probe", probed_at: "2026-12-01T09:00:00.000Z" }));
    expect(ais.lineUp([GLM, QWEN, NANOGPT, DEEPSEEK]).map((member) => member.model_id)).toEqual([GLM, DEEPSEEK]);
    expect(await look(run({ panel: panelOf(GLM, QWEN, DEEPSEEK) }))).toBe("READY");
    expect(await look(run({ panel: panelOf(GLM, QWEN) }))).toBe("GONE");
    expect(await look(run({ panel: panelOf(QWEN, NANOGPT) }))).toBe("GONE");
    const pass = ais.pass(undefined);
    expect([await pass.reachable(panelOf(GLM, QWEN)), await pass.reachable(panelOf(GLM, NANOGPT)), await pass.reachable(panelOf(GLM, HAIKU))]).toEqual([false, false, true]);
  });

  it("the gate that serves only such an AI has no say in whether others may wait, whatever it answers", async () => {
    const { ais, site } = arrange([GLM, DEEPSEEK, HAIKU, NANOGPT]);
    site.gates.set("nanogpt", { clears: false, state: "halted" } as never);
    expect([await ais.offered(), await ais.pass(undefined).inUse()]).toEqual([true, true]);
    site.gates.set(OTHER_GATE, { clears: false });
    expect([await ais.offered(), await ais.pass(undefined).inUse()]).toEqual([false, false]);
  });
});

let sent: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  for (const name of ["info", "warn", "error"] as const) vi.spyOn(console, name).mockImplementation(() => undefined);
  sent = vi.spyOn(globalThis, "fetch");
});
afterEach(() => {
  expect(sent, "a look sent something").not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe("gates that do not clear their own counts", () => {
  it("nobody is offered to wait for AIs, and the line starts its runs without a look, while one gate that answers does not say it clears its count", async () => {
    const { ais, room, site } = arrange([GLM, DEEPSEEK, HAIKU]);
    const now = async () => [await ais.offered(), await ais.pass(room).inUse()];
    expect(await now()).toEqual([true, true]);
    // A gate program from before the clearing call, or one that makes it only at a higher count.
    for (const gate of [OPEN_GATE, OTHER_GATE]) {
      site.gates.set(gate, { clears: false });
      expect(await now()).toEqual([false, false]);
      site.gates.set(gate, { clears: false, trials: { clearsFrom: 4 } as unknown as NonNullable<PreviewGateState["trials"]> });
      expect(await now()).toEqual([false, false]);
      site.gates.delete(gate);
    }
    site.clears = false;
    expect(await now()).toEqual([false, false]);
  });

  it("a gate that does not answer says neither: the others decide; none answering, nobody new waits, and those who do are left where they are", async () => {
    const { ais, room, site } = arrange([GLM, DEEPSEEK, HAIKU]);
    const now = async () => [await ais.offered(), await ais.pass(room).inUse()];
    site.gates.set(OTHER_GATE, { down: true });
    expect(await now()).toEqual([true, true]);
    site.gates.set(OPEN_GATE, { clears: false });
    expect(await now()).toEqual([false, false]);
    site.unreachable = true;
    expect(await now()).toEqual([false, true]);
  });
});

describe("a gate that lets a waiting run start", () => {
  it("open, with nothing counted and every AI's last check good, or none known: ready", async () => {
    const { look, check } = arrange();
    expect(await look()).toBe("READY");
    check(GLM, "HEALTHY");
    check(DEEPSEEK, "HEALTHY");
    expect(await look()).toBe("READY");
  });

  it.each([
    ["shut", { state: "halted" as const }], ["never opened", { state: "initialized" as const }], ["its window over", { windowOpen: false }],
    ["the AI not allowed", { enabledModels: [GLM] }], ["its calls for the day used", { posts: 10 }], ["one call counted", { count: 1 }], ["four counted", { count: 4 }]
  ])("not %s", async (_label, gate) => {
    const { look, site, later } = arrange();
    site.gates.set(OPEN_GATE, gate);
    expect(await look()).toBe("BUSY");
    // Time alone never opens it: an answered call does, the gate's own small one among them, or the Owner.
    later(6 * 60 * MINUTE);
    expect(await look()).toBe("BUSY");
    site.gates.delete(OPEN_GATE);
    expect(await look()).toBe("READY");
  });

  it("a gate that counts keeps nobody waiting who does not need it: with two companies behind the others, the debate starts", async () => {
    const { look, site, run, panel } = arrange([GLM, DEEPSEEK, HAIKU]);
    site.gates.set(OTHER_GATE, { count: 3 });
    expect(await look()).toBe("READY");
    // One that has only one other company behind the rest waits for that gate alone.
    expect(await look(run({ panel: [panel[0]!, panel[2]!] }))).toBe("BUSY");
    site.gates.set(OTHER_GATE, { count: 0 });
    expect(await look(run({ panel: [panel[0]!, panel[2]!] }))).toBe("READY");
  });

  it("not one that does not answer, and an AI with no gate is never counted on", async () => {
    const { look, site, run, panel } = arrange();
    site.unreachable = true;
    expect(await look()).toBe("BUSY");
    site.unreachable = false;
    const strange: DiscoveredPanelMember = { ...panel[0]!, model_id: "nobody/none" };
    expect(await look(run({ panel: [strange, panel[1]!] }))).toBe("GONE");
  });

  it("not when the gates' day has no room for the debate, however well its AIs answer", async () => {
    const { look, site } = arrange();
    site.dayLeft = false;
    expect(await look()).toBe("BUSY");
    site.dayLeft = true;
    expect(await look()).toBe("READY");
  });
});

describe("an AI whose last check did not answer", () => {
  it("is worth a try after three quiet minutes, and longer the longer it has been away by its stored checks, up to half an hour", async () => {
    const { look, check, later, site, ais, room, run } = arrange();
    const quietMinutes = async (): Promise<number> => {
      let minutes = 0;
      while (await look() === "BUSY" && minutes < 60) { later(MINUTE); minutes += 1; }
      expect(await look()).toBe("TRY");
      return minutes;
    };
    check(GLM, "ABSENT");
    check(DEEPSEEK, "HEALTHY");
    expect(await quietMinutes()).toBe(3);
    // The next check, ten minutes into the spell, failed too: ten quiet minutes now, whichever process looks.
    later(7 * MINUTE);
    check(GLM, "ABSENT");
    expect(await quietMinutes()).toBe(10);
    later(5 * 60 * MINUTE);
    check(GLM, "ABSENT");
    expect(await quietMinutes()).toBe(30);
    // It answered, and went again: a new spell, three minutes.
    check(GLM, "HEALTHY");
    expect(await look()).toBe("READY");
    later(MINUTE);
    check(GLM, "ABSENT");
    expect(await quietMinutes()).toBe(3);
    // Its gate opened again after a failed check: one run finds out, without a quiet time.
    check(GLM, "ABSENT");
    expect(await look()).toBe("BUSY");
    later(1);
    site.gates.set(OPEN_GATE, { activatedAt: site.now.toISOString() });
    expect(await look()).toBe("TRY");
    expect(await ais.pass(room).reachable(run().panel)).toBe(true);
  });

  it("the time a gate counts is no quiet time lost: ten minutes without a network, then the gate's own call answered, and it is a try at once", async () => {
    const { look, check, later, site } = arrange();
    for (const model of [GLM, DEEPSEEK]) check(model, "ABSENT");
    site.gates.set(OPEN_GATE, { count: 2 });
    later(10 * MINUTE);
    expect(await look()).toBe("BUSY");
    site.gates.delete(OPEN_GATE);
    expect(await look()).toBe("TRY");
  });

  it("a check that never reached the company, after five hours away: three minutes are enough once the gate says the company answered since", async () => {
    const { look, check, later, site } = arrange();
    const answered = (at: Date): void => {
      site.gates.set(OPEN_GATE, { trials: { clearsFrom: 1, lastAnsweredAt: at.toISOString() } as unknown as NonNullable<PreviewGateState["trials"]> });
    };
    const spell = (code: string): void => { check(GLM, "ABSENT", undefined, code); later(5 * 60 * MINUTE); check(GLM, "ABSENT", undefined, code); };
    check(DEEPSEEK, "HEALTHY");
    spell(PROVIDER_PROBE_UNBILLED_REFUSAL);
    // Its last answer is older than that check: the quiet time of a long spell.
    answered(new Date(site.now.getTime() - 1));
    later(29 * MINUTE);
    expect(await look()).toBe("BUSY");
    spell(PROVIDER_PROBE_UNBILLED_REFUSAL);
    later(1);
    answered(site.now);
    later(2 * MINUTE);
    expect(await look()).toBe("BUSY");
    later(MINUTE);
    expect(await look()).toBe("TRY");
    // The same where the server kept the check from a gate that had counted.
    spell(PROVIDER_PROBE_GATE_UNAVAILABLE);
    later(1);
    answered(site.now);
    later(3 * MINUTE);
    expect(await look()).toBe("TRY");
    // The company took the check and the AI itself gave no answer: that another call was answered says nothing about this AI.
    spell("PROVIDER_PROBE_TIMED_OUT");
    later(1);
    answered(site.now);
    later(29 * MINUTE);
    expect(await look()).toBe("BUSY");
  });

  it("two companies answering are enough: the others' last checks neither hold the run back nor make its start a try", async () => {
    const { look, check, later } = arrange([GLM, DEEPSEEK, HAIKU]);
    check(HAIKU, "ABSENT");
    expect(await look()).toBe("READY");
    later(WAITING_AIS_RULES.quietFromMs);
    expect(await look()).toBe("READY");
    check(DEEPSEEK, "ABSENT");
    expect(await look()).toBe("TRY");
    check(HAIKU, "ABSENT");
    expect(await look()).toBe("BUSY");
  });
});

describe("a debate its person started on one company's AIs", () => {
  it("starts when that company answers; an ordinary one waits for a second", async () => {
    const { look, run, check } = arrange();
    check(DEEPSEEK, "ABSENT");
    expect(await look(run({ receipt: ONE_COMPANY }))).toBe("READY");
    expect(await look()).toBe("BUSY");
  });
});

describe("a long line", () => {
  it("one look reads each gate once, however long the line", async () => {
    const { ais, room, run, site } = arrange();
    const pass = ais.pass(room);
    for (let no = 0; no < 20; no += 1) await pass.standing(run());
    expect([site.stateReads, site.roomReads]).toEqual([1, 1]);
  });
});

describe("the AIs of this release", () => {
  it("a run whose AIs this release does not ask at their address is GONE; its plan's own AIs are looked at apart", async () => {
    const { ais, room, panel, run, site } = arrange();
    const pass = ais.pass(room);
    expect(await pass.standing(run({ panel: panel.map((member) => ({ ...member, provider_ref: "elsewhere" })) }))).toBe("GONE");
    expect(await pass.standing(run({ panel: panel.map((member) => ({ ...member, model_id: "other/one" })) }))).toBe("GONE");
    expect(await pass.reachable(panel)).toBe(true);
    expect(await pass.reachable(panel.slice(0, 1))).toBe(false);
    site.gates.set(OPEN_GATE, { state: "halted" });
    expect(await ais.pass(room).reachable(panel)).toBe(false);
  });

  it("a run admitted without a check says so in its panel, and takes only AIs this release has an address for", () => {
    const { ais, site } = arrange();
    expect(ais.lineUp([GLM, "nobody/none"])).toEqual([{ provider_ref: `at:${GLM}`, maker: previewModelRow(GLM)!.maker, model_id: GLM,
      probe_evidence_ref: WAITING_PANEL_EVIDENCE, probed_at: site.now.toISOString() }]);
  });

  it("the room looks at a run whose AIs are still away as a whole every ten minutes, well inside the time its reason names", () => {
    const { ais, room, site } = arrange();
    const due = (ago: number) => ais.pass(room).wholeLookDue(new Date(site.now.getTime() - ago));
    expect([ais.pass(room).wholeLookDue(null), due(10 * MINUTE), due(10 * MINUTE - 1)]).toEqual([true, true, false]);
  });
});
