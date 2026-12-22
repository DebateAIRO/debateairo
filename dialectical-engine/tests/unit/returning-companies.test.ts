/**
 * Noticing that a company missing at the Start of a one-company debate can be reached again (apps/runner/src/returning-companies.ts),
 * with a clock and a store the cases drive: whom a look seeks, when it is made, when it asks nothing, what a drop-out does, and that
 * nothing is ever waited for. The real call scheduler gives the slots. Every AI, company and gate is made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ONE_COMPANY_RECEIPT_MEMBER } from "@debateai/budget";
import { PROVIDER_PROBE_UNBILLED_REFUSAL, type ProviderProbeObservation } from "@debateai/providers";
import { computeStructuralCeilingBasis, debateShapePolicyStartValues, resolveDebateShapeV2 } from "@debateai/register";
import { createCallScheduler } from "../../apps/runner/src/call-scheduler.js";
import { RETURNING_COMPANY_WAITS_MS, createReturningCompanies, type ReturningCompanyPickup } from "../../apps/runner/src/returning-companies.js";

const MINUTE = 60_000;
const START = Date.UTC(2026, 0, 5, 10, 0, 0);
const RUN = "11111111-1111-4111-8111-111111111111";

const target = (providerRef: string, maker: string, model = `${providerRef}-model`) => Object.freeze({ providerRef, maker, model });
const OWN = target("own", "Own company");
const OWN_OTHER = target("own-other", "Own company");
const ALPHA = target("alpha", "Alpha");
const ALPHA_TWIN = target("alpha-twin", "Alpha", ALPHA.model);
const ALPHA_SMALL = target("alpha-small", "Alpha");
const BETA = target("beta", "Beta");
const OUTSIDE = target("outside", "Outside company");
const TARGETS = [OWN, OWN_OTHER, ALPHA, ALPHA_TWIN, ALPHA_SMALL, BETA, OUTSIDE];

/** A path debate's receipt as admission mints it, for one company or for several. */
const receipt = (oneCompany: boolean, plan: "plus" | "free" = "plus"): unknown => {
  const minted = resolveDebateShapeV2(debateShapePolicyStartValues(), plan, { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard",
    paths: 3, pathsSource: "MENU" }, 2);
  const shapeV2 = oneCompany ? { ...minted, graders: 0, closeCallExtraGraders: 0 } : minted;
  const basis = computeStructuralCeilingBasis({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1,
    maxCooldownHoldsPerRun: 2, branchingFactor: 2, compositionSegmentCap: 3, fixedOrgansPerComposition: 5, reviewerCallsPerNode: 1,
    synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, panelSize: 2, depth: 1, shapeV2, ...(oneCompany ? { oneCompany: true as const } : {}) });
  expect((basis as Record<string, unknown>)[ONE_COMPANY_RECEIPT_MEMBER]).toBe(oneCompany ? true : undefined);
  return basis;
};

type Answer = "UP" | "DOWN" | "UNSENT" | "HANGS";
function world(options: Readonly<{ lineUp?: readonly string[] | null; freeLineUp?: readonly string[]; gates?: Readonly<Record<string, string>>; unhealthy?: string }> = {}) {
  let clock = START;
  const rows: ProviderProbeObservation[] = [];
  const asked: { ref: string; minute: number }[] = [];
  const answers = new Map<string, Answer>();
  const plansRead: boolean[] = [];
  let reads = 0;
  let mayAsk = true;
  let readFails = false;
  const scheduler = createCallScheduler({ policy: { perDebate: 12, perModelPerDebate: 3, perModelPerRunner: { default: 50 } } });
  if (options.unhealthy !== undefined) scheduler.markGateUnhealthy(options.unhealthy);
  const row = (ref: typeof ALPHA, state: "HEALTHY" | "ABSENT", failureCode: string | null = null, at = clock): ProviderProbeObservation =>
    Object.freeze({ probeEvidenceRef: `row-${String(rows.length)}-${ref.providerRef}-${String(at)}`, providerRef: ref.providerRef, maker: ref.maker, state,
      modelId: state === "HEALTHY" ? ref.model : null, failureCode: state === "HEALTHY" ? null : failureCode ?? "PROVIDER_PROBE_TIMED_OUT", probedAt: new Date(at) });
  const companies = createReturningCompanies({
    targets: TARGETS,
    seatedModelsOf: (_runId, free) => {
      plansRead.push(free);
      return free ? options.freeLineUp ?? [] : options.lineUp === undefined ? [OWN.model, ALPHA.model, BETA.model] : options.lineUp;
    },
    probes: {
      readLatest: async (refs) => {
        reads += 1;
        if (readFails) throw new Error("made-up database failure");
        return refs.flatMap((ref) => rows.filter((entry) => entry.providerRef === ref)
          .sort((left, right) => right.probedAt.getTime() - left.probedAt.getTime()).slice(0, 1));
      },
      record: async (entry) => { rows.push(entry); }
    },
    observe: async (one) => {
      asked.push({ ref: one.providerRef, minute: (clock - START) / MINUTE });
      const answer = answers.get(one.providerRef) ?? "DOWN";
      if (answer === "HANGS") return new Promise<never>(() => undefined);
      return answer === "UP" ? row(one, "HEALTHY") : row(one, "ABSENT", answer === "UNSENT" ? PROVIDER_PROBE_UNBILLED_REFUSAL : null);
    },
    scheduler,
    subjects: { subjectOf: (ref) => ({ model: TARGETS.find((one) => one.providerRef === ref)!.model, vendor: "made-up", gate: options.gates?.[ref] ?? null }) },
    mayAsk: () => mayAsk,
    now: () => clock
  });
  const pickup = (changes: Partial<ReturningCompanyPickup> = {}) =>
    companies.pickup({ runId: RUN, envelopeBasis: receipt(true), panel: [{ maker: OWN.maker }], ...changes });
  return {
    companies, pickup, rows, asked, answers, plansRead, row,
    reads: () => reads,
    at: (minutes: number) => { clock = START + minutes * MINUTE; },
    stopAsking: () => { mayAsk = false; },
    failReads: (fails: boolean) => { readFails = fails; }
  };
}
/** Lets what a look started run to its end (nothing here waits for real time). */
const settle = async (): Promise<void> => { for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => { setImmediate(resolve); }); };
const refs = (list: readonly Readonly<{ providerRef: string }>[]): string[] => list.map((one) => one.providerRef);

let lines: string[];
beforeEach(() => {
  lines = [];
  vi.spyOn(console, "warn").mockImplementation((line: unknown) => { lines.push(String(line)); });
});
afterEach(() => { vi.restoreAllMocks(); });

describe("whom a look seeks", () => {
  it("only the AIs of other companies in the debate's plan line-up, one probe for each model, in the line-up's order", async () => {
    const w = world({ lineUp: [BETA.model, OWN.model, OWN_OTHER.model, ALPHA.model] });
    w.answers.set("alpha", "UP");
    w.answers.set("beta", "UP");
    w.answers.set("outside", "UP");
    const watch = w.pickup();
    await settle();
    // The company's own other AI, the model outside the line-up and Alpha's small model were never asked; Alpha's twin ref is the same model.
    expect(refs(w.asked.map(({ ref }) => ({ providerRef: ref })))).toEqual(["beta", "alpha"]);
    expect(watch.reachableNow()).toEqual([
      { providerRef: "beta", maker: "Beta", model: BETA.model }, { providerRef: "alpha", maker: "Alpha", model: ALPHA.model }]);
    // One answer, a row of its own for every ref that serves the model.
    expect(w.rows.map((row) => [row.providerRef, row.state])).toEqual(expect.arrayContaining([["alpha", "HEALTHY"], ["alpha-twin", "HEALTHY"], ["beta", "HEALTHY"]]));
    expect(new Set(w.rows.map((row) => row.probeEvidenceRef)).size).toBe(3);
  });

  it("a debate of several companies never looks, whatever is missing", async () => {
    const w = world();
    w.answers.set("alpha", "UP");
    const watch = w.pickup({ envelopeBasis: receipt(false) });
    for (const minute of [0, 5, 60, 600]) { w.at(minute); expect(watch.reachableNow()).toEqual([]); await settle(); }
    expect([w.asked, w.reads(), w.plansRead]).toEqual([[], 0, []]);
  });

  it("a one-company debate whose line-up holds no other company, or that has no line-up, never looks", async () => {
    for (const lineUp of [[OWN.model, OWN_OTHER.model], [], null]) {
      const w = world({ lineUp });
      const watch = w.pickup();
      for (const minute of [0, 5, 60]) { w.at(minute); expect(watch.reachableNow()).toEqual([]); await settle(); }
      expect([w.asked, w.reads()]).toEqual([[], 0]);
    }
  });

  it("a debate on Free is held to the Free line-up", async () => {
    const w = world({ freeLineUp: [OWN.model, BETA.model] });
    w.pickup({ envelopeBasis: receipt(true, "free") });
    await settle();
    expect(w.plansRead).toEqual([true]);
    expect(w.asked.map(({ ref }) => ref)).toEqual(["beta"]);
  });
});

describe("when it looks", () => {
  it("at the pickup, then 5, 10 and 20 minutes after the look before, then every 20, and only when a check asks", async () => {
    expect(RETURNING_COMPANY_WAITS_MS).toEqual([5 * MINUTE, 10 * MINUTE, 20 * MINUTE]);
    const w = world({ lineUp: [OWN.model, ALPHA.model] });
    const watch = w.pickup();
    await settle();
    // A check starts every half minute for 80 minutes.
    for (let minute = 0; minute <= 80; minute += 0.5) { w.at(minute); expect(watch.reachableNow()).toEqual([]); await settle(); }
    expect(w.asked.map(({ minute }) => minute)).toEqual([0, 5, 15, 35, 55, 75]);
    // No check for an hour: nothing is asked by itself, and one look when the next check starts.
    w.at(150);
    await settle();
    expect(w.asked).toHaveLength(6);
    watch.reachableNow();
    await settle();
    expect(w.asked.map(({ minute }) => minute).slice(6)).toEqual([150]);
  });

  it("a fresh record of the site's answers for the look: no probe, back or still missing", async () => {
    const w = world();
    w.rows.push(w.row(ALPHA, "HEALTHY", null, START - 4 * MINUTE), w.row(BETA, "ABSENT", null, START - 5 * MINUTE));
    const watch = w.pickup();
    await settle();
    expect(refs(watch.reachableNow())).toEqual(["alpha"]);
    expect(w.asked).toEqual([]);
    // The next look: Beta's record is old by then, and somebody else's Start has just had its answer.
    w.at(5);
    w.rows.push(w.row(BETA, "HEALTHY", null, START + 3 * MINUTE));
    watch.reachableNow();
    await settle();
    expect(refs(watch.reachableNow())).toEqual(["alpha", "beta"]);
    expect(w.asked).toEqual([]);
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual(["alpha", "beta"].map((providerRef) =>
      ({ kind: "DEBATEAI_RETURNING_COMPANY", event: "BACK", runId: RUN, providerRef })));
  });

  it("an old record, one dated later than now, or none leads to one probe", async () => {
    for (const age of [5 * MINUTE + 1, -MINUTE, null]) {
      const w = world({ lineUp: [OWN.model, ALPHA.model] });
      if (age !== null) w.rows.push(w.row(ALPHA, "HEALTHY", null, START - age));
      const watch = w.pickup();
      await settle();
      expect(w.asked.map(({ ref }) => ref), String(age)).toEqual(["alpha"]);
      expect(watch.reachableNow()).toEqual([]);
    }
  });

  it("the newest record of a model's refs decides, and a record of another model or company is none", async () => {
    const w = world({ lineUp: [OWN.model, ALPHA.model] });
    w.rows.push(w.row(ALPHA, "HEALTHY", null, START - 3 * MINUTE), w.row(ALPHA_TWIN, "ABSENT", null, START - MINUTE));
    const watch = w.pickup();
    await settle();
    expect([w.asked, watch.reachableNow()]).toEqual([[], []]);
    const other = world({ lineUp: [OWN.model, ALPHA.model] });
    other.rows.push({ ...other.row(ALPHA, "HEALTHY", null, START), modelId: "another-model" });
    const otherWatch = other.pickup();
    await settle();
    expect(otherWatch.reachableNow()).toEqual([]);
  });

  it("a restart is a pickup: one look, which asks nothing while the look before it is fresh", async () => {
    const w = world({ lineUp: [OWN.model, ALPHA.model] });
    w.pickup();
    await settle();
    for (const minute of [1, 2, 4.5]) { w.at(minute); w.pickup(); await settle(); }
    expect(w.asked.map(({ minute }) => minute)).toEqual([0]);
    w.at(6);
    const later = w.pickup();
    await settle();
    for (const minute of [7, 8, 10.5]) { w.at(minute); later.reachableNow(); await settle(); }
    expect(w.asked.map(({ minute }) => minute)).toEqual([0, 6]);
    w.at(11);
    later.reachableNow();
    await settle();
    expect(w.asked.map(({ minute }) => minute)).toEqual([0, 6, 11]);
  });

  it("two debates that look at the same moment share one probe", async () => {
    const w = world({ lineUp: [OWN.model, ALPHA.model] });
    w.answers.set("alpha", "UP");
    const [one, two] = [w.pickup(), w.pickup({ runId: "22222222-2222-4222-8222-222222222222" })];
    await settle();
    expect(w.asked).toHaveLength(1);
    expect([refs(one.reachableNow()), refs(two.reachableNow())]).toEqual([["alpha"], ["alpha"]]);
  });

  it("nothing is asked once the release starts no new call, nor of an AI already back", async () => {
    const w = world();
    w.answers.set("alpha", "UP");
    const watch = w.pickup();
    await settle();
    w.at(5);
    watch.reachableNow();
    await settle();
    expect(w.asked.map(({ ref }) => ref)).toEqual(["alpha", "beta", "beta"]);
    w.stopAsking();
    w.at(15);
    watch.reachableNow();
    await settle();
    expect(w.asked).toHaveLength(3);
  });
});

describe("a company that drops out again", () => {
  it("is neither named nor asked until the next pickup, whichever of its AIs failed", async () => {
    const w = world({ lineUp: [OWN.model, ALPHA.model, ALPHA_SMALL.model, BETA.model] });
    for (const ref of ["alpha", "alpha-small", "beta"]) w.answers.set(ref, "UP");
    const watch = w.pickup();
    await settle();
    expect(refs(watch.reachableNow())).toEqual(["alpha", "alpha-small", "beta"]);
    watch.droppedOut("alpha-twin");
    const before = w.asked.length;
    for (const minute of [0, 5, 15, 35]) { w.at(minute); expect(refs(watch.reachableNow())).toEqual(["beta"]); await settle(); }
    expect(w.asked).toHaveLength(before);
    const next = w.pickup();
    await settle();
    expect(refs(next.reachableNow())).toEqual(["alpha", "alpha-small", "beta"]);
  });

  it("the run's sit-out book says it too, also of an AI not yet back", async () => {
    const w = world();
    w.answers.set("alpha", "UP");
    const out = new Set<string>();
    const watch = w.pickup({ sitsOut: (ref) => out.has(ref) });
    await settle();
    expect(refs(watch.reachableNow())).toEqual(["alpha"]);
    out.add("alpha").add("beta");
    expect(watch.reachableNow()).toEqual([]);
    w.at(5);
    expect(watch.reachableNow()).toEqual([]);
    await settle();
    expect(w.asked.map(({ ref }) => ref)).toEqual(["alpha", "beta"]);
  });
});

describe("the debate never waits and never fails for a look", () => {
  it("an AI that never answers is not back, is not asked twice, and holds up no other", async () => {
    const w = world();
    w.answers.set("alpha", "HANGS");
    const watch = w.pickup();
    for (const minute of [0, 5, 15]) { w.at(minute); expect(watch.reachableNow()).toEqual([]); await settle(); }
    expect(w.asked.filter(({ ref }) => ref === "alpha")).toHaveLength(1);
    w.answers.set("beta", "UP");
    w.at(35);
    expect(watch.reachableNow()).toEqual([]);
    await settle();
    expect(refs(watch.reachableNow())).toEqual(["beta"]);
  });

  it("a look whose read fails asks nobody, leaves one line without words, and the next look is made in its turn", async () => {
    const w = world({ lineUp: [OWN.model, ALPHA.model] });
    w.answers.set("alpha", "UP");
    w.failReads(true);
    const watch = w.pickup();
    await settle();
    expect([w.asked, watch.reachableNow()]).toEqual([[], []]);
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([{ kind: "DEBATEAI_RETURNING_COMPANY", event: "LOOK_FAILED", runId: RUN, providerRef: null }]);
    w.failReads(false);
    w.at(5);
    watch.reachableNow();
    await settle();
    expect(refs(watch.reachableNow())).toEqual(["alpha"]);
  });
});

describe("a gate that cannot reach its vendor", () => {
  const gates = { alpha: "shared", "alpha-small": "shared", beta: "shared" };
  const lineUp = [OWN.model, ALPHA.model, ALPHA_SMALL.model, BETA.model];

  it("gets one unsent probe a look when its probes can only go one after another", async () => {
    const w = world({ lineUp, gates, unhealthy: "shared" });
    for (const ref of Object.keys(gates)) w.answers.set(ref, "UNSENT");
    const watch = w.pickup();
    await settle();
    expect(w.asked.map(({ ref }) => ref)).toEqual(["alpha"]);
    w.at(5);
    watch.reachableNow();
    await settle();
    expect(w.asked).toHaveLength(2);
  });

  it("is asked for all its AIs together when it has the slots", async () => {
    const w = world({ lineUp, gates });
    for (const ref of Object.keys(gates)) w.answers.set(ref, "UNSENT");
    w.pickup();
    await settle();
    expect(w.asked.map(({ ref }) => ref)).toEqual(["alpha", "alpha-small", "beta"]);
  });
});
