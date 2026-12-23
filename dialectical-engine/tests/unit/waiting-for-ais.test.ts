/**
 * When the AIs a waiting debate or dig needs count as reachable again (apps/api/src/waiting-for-ais.ts, migration 0281), found without asking
 * any AI: what each gate has counted, what the last checks said, how long an AI has been away, and how many waiting runs may start at once.
 * The start itself is proven on a real database in tests/integration/waiting-for-ais-0281.test.ts. Made-up gates and checks.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiscoveredPanelMember, ProviderProbeRecord } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { previewModelRow, type PreviewGateRemaining, type PreviewGateState } from "@debateai/providers";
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
    gates: new Map<string, Partial<PreviewGateState> & { count?: number; posts?: number }>(), checks: new Map<string, ProviderProbeRecord>() };
  const addresses = models.map((model) => ({ providerRef: `at:${model}`, maker: previewModelRow(model)!.maker, model }));
  const stateOf = (gate: string) => async (): Promise<PreviewGateState> => {
    site.stateReads += 1;
    if (site.unreachable) throw new TypedDomainError("PREVIEW_GATE_UNREACHABLE", "test");
    const { count = 0, posts = 0, ...rest } = site.gates.get(gate) ?? {};
    return { provider: gate, state: "active", reason: null, haltedAt: null, activatedAt: null, openUntilUtc: null, windowOpen: true, today: "2026-12-01",
      enabledModels: models, halts: [], haltsTotal: 0, haltEntry: null, reopens: [], serverCommand: "none",
      reopen: { offered: false, allowedNow: false, refusal: null, usedToday: 0, dayLimit: 0 },
      counts: { today_posts: posts, max_paid_posts_per_day: 10, unsent_streak: count } as unknown as PreviewGateState["counts"], ...rest };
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
  const ais = createWaitingAis({ addresses, gates: { [OPEN_GATE]: { state: stateOf(OPEN_GATE) }, [OTHER_GATE]: { state: stateOf(OTHER_GATE) } },
    readLatest: async (refs) => [...site.checks.values()].filter((row) => refs.includes(row.providerRef)), clock: () => site.now });
  const panel = ais.lineUp(models);
  const run = (extra: Partial<WaitingAisRun> = {}): WaitingAisRun => ({ panel, receipt: RECEIPT, storyTier: "low", rotated: false, ...extra });
  const check = (model: string, state: "HEALTHY" | "ABSENT", at: Date = site.now): void => {
    site.checks.set(model, { probeEvidenceRef: "probe", providerRef: `at:${model}`, maker: previewModelRow(model)!.maker, state, modelId: state === "HEALTHY" ? model : null,
      failureCode: state === "HEALTHY" ? null : "PROVIDER_PROBE_TIMED_OUT", probedAt: at });
  };
  const later = (ms: number): void => { site.now = new Date(site.now.getTime() + ms); };
  const look = (which: WaitingAisRun = run()) => ais.pass(room).standing(which);
  return { site, ais, room, panel, run, check, later, look };
}

let sent: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  for (const name of ["info", "warn", "error"] as const) vi.spyOn(console, name).mockImplementation(() => undefined);
  sent = vi.spyOn(globalThis, "fetch");
});
afterEach(() => {
  expect(sent, "a look sent something").not.toHaveBeenCalled();
  vi.restoreAllMocks();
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
    ["the AI not allowed", { enabledModels: [GLM] }], ["its calls for the day used", { posts: 10 }], ["two calls counted", { count: 2 }], ["four counted", { count: 4 }]
  ])("not %s", async (_label, gate) => {
    const { look, site, later } = arrange();
    site.gates.set(OPEN_GATE, gate);
    expect(await look()).toBe("BUSY");
    // Time alone never opens it: another call's answer does, or the Owner.
    later(6 * 60 * MINUTE);
    expect(await look()).toBe("BUSY");
    site.gates.delete(OPEN_GATE);
    expect(await look()).toBe("READY");
  });

  it("two calls counted stop even a debate that would ask one AI there, however long they are left alone", async () => {
    const { look, site, later, run, panel } = arrange([GLM, DEEPSEEK, HAIKU]);
    const one = run({ panel: [panel[0]!, panel[2]!] });
    expect(await look(one)).toBe("READY");
    site.gates.set(OPEN_GATE, { count: 2 });
    expect(await look(one)).toBe("BUSY");
    later(6 * 60 * MINUTE);
    expect(await look(one)).toBe("BUSY");
  });

  it("one call counted: only once the gate has been left alone for an hour, counted again from any answer in between", async () => {
    const { look, site, later } = arrange();
    site.gates.set(OPEN_GATE, { count: 1 });
    expect(await look()).toBe("BUSY");
    later(WAITING_AIS_RULES.countedOnceMs - 1);
    expect(await look()).toBe("BUSY");
    later(1);
    expect(await look()).toBe("READY");
    site.gates.set(OPEN_GATE, { count: 0 });
    expect(await look()).toBe("READY");
    site.gates.set(OPEN_GATE, { count: 1 });
    expect(await look()).toBe("BUSY");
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
  it("is worth one try after three quiet minutes, and longer the longer it is away, up to half an hour", async () => {
    const { look, check, later, site } = arrange();
    check(GLM, "ABSENT");
    check(DEEPSEEK, "HEALTHY");
    expect(await look()).toBe("BUSY");
    later(WAITING_AIS_RULES.quietFromMs - 1);
    expect(await look()).toBe("BUSY");
    later(1);
    expect(await look()).toBe("READY");
    // The next check, ten minutes into the spell, failed too: ten quiet minutes now.
    later(7 * MINUTE);
    check(GLM, "ABSENT");
    later(10 * MINUTE - 1);
    expect(await look()).toBe("BUSY");
    later(1);
    expect(await look()).toBe("READY");
    later(5 * 60 * MINUTE);
    check(GLM, "ABSENT");
    later(WAITING_AIS_RULES.quietToMs - 1);
    expect(await look()).toBe("BUSY");
    later(1);
    expect(await look()).toBe("READY");
    // It answered, and went again: a new spell, three minutes.
    check(GLM, "HEALTHY");
    expect(await look()).toBe("READY");
    later(MINUTE);
    check(GLM, "ABSENT");
    expect(await look()).toBe("BUSY");
    later(WAITING_AIS_RULES.quietFromMs);
    expect(await look()).toBe("READY");
    // Its gate opened again after a failed check: what that check met is over.
    check(GLM, "ABSENT");
    expect(await look()).toBe("BUSY");
    later(1);
    site.gates.set(OPEN_GATE, { activatedAt: site.now.toISOString() });
    expect(await look()).toBe("READY");
  });

  it("two companies answering are enough: the others' last checks do not hold the run back", async () => {
    const { look, check } = arrange([GLM, DEEPSEEK, HAIKU]);
    check(HAIKU, "ABSENT");
    expect(await look()).toBe("READY");
    check(DEEPSEEK, "ABSENT");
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

describe("how many waiting runs start at once", () => {
  it("never more checks out at a gate than it can lose: the next run waits for the checks of the last", async () => {
    const { ais, room, run, check, later, site } = arrange();
    const pass = ais.pass(room);
    const starts: string[] = [];
    for (let no = 0; no < 6; no += 1) {
      if (await pass.standing(run()) !== "READY") break;
      pass.started(run());
      starts.push(String(no));
    }
    expect(starts).toHaveLength(1);
    expect(starts.length * 2).toBeLessThanOrEqual(WAITING_AIS_RULES.unansweredAtOnce);
    later(MINUTE);
    expect(await ais.pass(room).standing(run())).toBe("BUSY");
    // The checks came back: room for the next.
    check(GLM, "HEALTHY");
    check(DEEPSEEK, "HEALTHY");
    expect(await ais.pass(room).standing(run())).toBe("READY");
    // What the gate has counted takes from the same room.
    later(MINUTE);
    ais.pass(room).started(run({ panel: run().panel.slice(0, 1) }));
    expect(await ais.pass(room).standing(run())).toBe("READY");
    site.gates.set(OPEN_GATE, { count: 1 });
    expect(await ais.pass(room).standing(run())).toBe("BUSY");
  });

  it("a start whose check never comes back is forgotten after a quarter of an hour", async () => {
    const { ais, room, run, later } = arrange();
    ais.pass(room).started(run());
    later(WAITING_AIS_RULES.checkForgottenMs - 1);
    expect(await ais.pass(room).standing(run())).toBe("BUSY");
    later(1);
    expect(await ais.pass(room).standing(run())).toBe("READY");
  });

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
