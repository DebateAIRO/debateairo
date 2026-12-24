// A LOOK FOR A MISSING COMPANY BESIDE A PICKUP'S CHECK (returning-companies.ts, pickup-checks.ts), over the REAL gate program (offline). Each
// reads the gate for itself and neither knows of the other's call that is still out, so both may leave at the same moment for a company that
// is away. From any count of the gate the two together leave it at three at most, one below where it holds everybody's calls back.
import { afterEach, describe, expect, it } from "vitest";
import { PreviewGateUnsent, PROVIDER_PROBE_UNBILLED_REFUSAL, previewModelRowForRef, type PreviewGateState, type ProviderProbeObservation } from "@debateai/providers";
import { computeStructuralCeilingBasis, debateShapePolicyStartValues, resolveDebateShapeV2 } from "@debateai/register";
import { createCallScheduler } from "../../apps/runner/src/call-scheduler.js";
import { createGateBook } from "../../apps/runner/src/gate-book.js";
import { createPickupChecks } from "../../apps/runner/src/pickup-checks.js";
import { createReturningCompanies } from "../../apps/runner/src/returning-companies.js";
import { realGates } from "../support/other-company-gates.js";

/** Three AIs behind DeepInfra's gate: the one-company debate's own, the one it misses, and another debate's. */
const [OWN, MISSING, ELSEWHERE] = ["preview:qwen-3-8-flash", "preview:deepseek-v4-1-flash-1017", "preview:mimo-v2-6-pro"] as const;
const modelOf = (ref: string): string => previewModelRowForRef(ref)!.model;
const TARGETS = [OWN, MISSING].map((providerRef) => Object.freeze({ providerRef, maker: `maker of ${providerRef}`, model: modelOf(providerRef) }));
const subjects = { subjectOf: (ref: string) => ({ model: modelOf(ref), vendor: "deepinfra", gate: "deepinfra" }) };
const ONE_COMPANY = computeStructuralCeilingBasis({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1,
  maxCooldownHoldsPerRun: 2, branchingFactor: 2, compositionSegmentCap: 3, fixedOrgansPerComposition: 5, reviewerCallsPerNode: 1,
  synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, panelSize: 1, depth: 1, oneCompany: true,
  shapeV2: { ...resolveDebateShapeV2(debateShapePolicyStartValues(), "plus", { depthMode: "adaptive", scrutiny: "standard",
    answerLength: "standard", paths: 3, pathsSource: "MENU" }, 2), graders: 0, closeCallExtraGraders: 0 } });
const settled = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 1_150); });

let gates: ReturnType<typeof realGates>;
afterEach(() => { gates?.close(); });

/** The gate stands at `from`; a look and a pickup's check read it, and once both that will leave have read, their calls go, all lost. */
async function together(from: number, clears: boolean): Promise<Readonly<{ left: readonly string[]; count: number; state: string }>> {
  gates = realGates();
  await gates.alreadyAt("deepinfra", modelOf(ELSEWHERE), from);
  await settled();
  const state = async (gate: string): Promise<PreviewGateState> => ({ ...await gates.readGate(gate), ...(clears ? { trials: { clearsFrom: 1 } } : {}) } as PreviewGateState);
  const left: string[] = [];
  let bothLeft = (): void => undefined;
  // Neither call reaches the gate before the other has decided: the moment in which they cannot count each other.
  const meet = Promise.race([new Promise<void>((resolve) => { bothLeft = resolve; }), settled()]);
  const lost = async (who: string, model: string): Promise<void> => {
    left.push(who);
    if (left.length === 2) bothLeft();
    await meet;
    await gates.call("deepinfra", model, false);
  };
  const absent = (ref: string): ProviderProbeObservation => ({ probeEvidenceRef: `made-up:${ref}`, providerRef: ref, maker: `maker of ${ref}`, state: "ABSENT",
    modelId: null, failureCode: PROVIDER_PROBE_UNBILLED_REFUSAL, probedAt: new Date() });
  const companies = createReturningCompanies({ targets: TARGETS, seatedModelsOf: () => TARGETS.map(({ model }) => model),
    probes: { readLatest: async () => [], record: async () => undefined },
    observe: async (target) => { await lost("LOOK", target.model); return absent(target.providerRef); },
    scheduler: createCallScheduler({ policy: { perDebate: 12, perModelPerDebate: 3, perModelPerRunner: { default: 50 } } }), subjects, gateState: state, pause: async () => undefined });
  const checks = createPickupChecks({ subjects, book: createGateBook({ readGate: state }), gates: { deepinfra: { places: async () => 10 } }, mayTryLast: () => true,
    pause: async () => undefined, sleep: async () => undefined,
    fetch: (async () => { await lost("PICKUP", modelOf(ELSEWHERE)); throw new PreviewGateUnsent(); }) as typeof fetch,
    observe: async (_ref, through) => {
      try { await through("http://gate.test/"); } catch { /* The check ends as an AI that was not reached. */ }
      return { state: "ABSENT", modelId: null, failureCode: "PROVIDER_PROBE_NOT_ANSWERED" };
    } });
  const watch = companies.pickup({ runId: "made-up-run", envelopeBasis: ONE_COMPANY, panel: [{ maker: TARGETS[0]!.maker }] });
  const check = checks.one(ELSEWHERE, async () => true);
  await Promise.all([watch.firstLook, check]);
  const { count, state: open } = await gates.figures("deepinfra");
  return { left: [...left].sort(), count, state: open };
}

describe("a look and a pickup's check at the same moment, their company away", () => {
  it.each([[0, 2], [1, 3]])("the gate at %i: both leave, and it stands at %i, open", async (from, count) => {
    expect(await together(from, true)).toEqual({ left: ["LOOK", "PICKUP"], count, state: "active" });
  }, 30_000);

  it.each([2, 3])("the gate at %i: neither leaves", async (from) => {
    expect(await together(from, true)).toEqual({ left: [], count: from, state: "active" });
  }, 30_000);

  it.each([[0, 2], [1, 3]])("a gate that does not bring its count back by itself, at %i: the two leave it at %i at most", async (from, most) => {
    const { count, state } = await together(from, false);
    expect(state).toBe("active");
    expect(count).toBeLessThanOrEqual(most);
  }, 30_000);
});
