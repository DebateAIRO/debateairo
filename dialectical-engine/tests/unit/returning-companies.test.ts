/**
 * Noticing that a company missing at the Start of a one-company debate can be reached again (apps/runner/src/returning-companies.ts),
 * with a clock and a store the cases drive: whom a look seeks, when it is made, when it asks nothing, what a drop-out does, and that
 * nothing is ever waited for. The real call scheduler gives the slots. Every AI, company and gate is made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ONE_COMPANY_RECEIPT_MEMBER } from "@debateai/budget";
import { PROVIDER_PROBE_UNBILLED_REFUSAL, parsePreviewGateState, type PreviewGateState, type ProviderProbeObservation } from "@debateai/providers";
import { computeStructuralCeilingBasis, debateShapePolicyStartValues, resolveDebateShapeV2 } from "@debateai/register";
import { createCallScheduler } from "../../apps/runner/src/call-scheduler.js";
import {
  PROBE_HOLDS_RELEASE_MS, PROBE_NOT_FROM, RETURNING_COMPANY_LOOK_EVERY_MS, countedBriefly, createReturningCompanies, type ReturningCompanyPickup
} from "../../apps/runner/src/returning-companies.js";
import { createModelCallCounter, createRunnerRetirementSignal, startRunnerRetirement } from "../../apps/runner/src/runner-retirement.js";
import { stubGateState } from "../support/preview-gate-stubs.js";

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

/** A gate's state as the gate writes it: open, nothing counted, but for the changes. */
const gateIs = (gate: string, changes: Readonly<Record<string, unknown>> = {}, counts: Readonly<Record<string, number>> = {}): PreviewGateState => {
  const plain = stubGateState(gate) as { counts: Record<string, number> };
  const state = parsePreviewGateState({ ...plain, ...changes, counts: { ...plain.counts, ...counts } });
  if (state === undefined) throw new Error("test: not a gate's state");
  return state;
};

type Answer = "UP" | "DOWN" | "UNSENT" | "HANGS";
function world(options: Readonly<{ lineUp?: readonly string[] | null; freeLineUp?: readonly string[]; gates?: Readonly<Record<string, string | null>>;
  pause?: (ms: number) => Promise<void>; stays?: (runId: string) => Promise<boolean> }> = {}) {
  let clock = START;
  const rows: ProviderProbeObservation[] = [];
  const asked: { ref: string; minute: number }[] = [];
  const answers = new Map<string, Answer>();
  const plansRead: boolean[] = [];
  let reads = 0;
  let mayAsk = true;
  let readFails = false;
  const scheduler = createCallScheduler({ policy: { perDebate: 12, perModelPerDebate: 3, perModelPerRunner: { default: 50 } } });
  const gateReads: string[] = [];
  let gateState = async (gate: string): Promise<PreviewGateState> => gateIs(gate);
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
    subjects: { subjectOf: (ref) => ({ model: TARGETS.find((one) => one.providerRef === ref)!.model, vendor: "made-up", gate: options.gates?.[ref] === undefined ? `gate-of-${ref}` : options.gates[ref]! }) },
    gateState: (gate) => { gateReads.push(gate); return gateState(gate); },
    // The time a probe's turn and a good answer leave for the gate's own second passes at once.
    pause: options.pause ?? (async () => undefined),
    mayAsk: () => mayAsk,
    ...(options.stays === undefined ? {} : { stays: options.stays }),
    now: () => clock
  });
  const pickup = (changes: Partial<ReturningCompanyPickup> = {}) =>
    companies.pickup({ runId: RUN, envelopeBasis: receipt(true), panel: [{ maker: OWN.maker }], ...changes });
  return {
    companies, pickup, rows, asked, answers, plansRead, row,
    reads: () => reads,
    at: (minutes: number) => { clock = START + minutes * MINUTE; },
    gateReads,
    gate: (read: (gate: string) => Promise<PreviewGateState>) => { gateState = read; },
    stopAsking: () => { mayAsk = false; },
    failReads: (fails: boolean) => { readFails = fails; }
  };
}
/** Lets what a look started run to its end (nothing here waits for real time). */
const settle = async (): Promise<void> => { for (let turn = 0; turn < 12; turn += 1) await new Promise((resolve) => { setImmediate(resolve); }); };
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
      { providerRef: "beta", maker: "Beta", model: BETA.model, seenAt: START }, { providerRef: "alpha", maker: "Alpha", model: ALPHA.model, seenAt: START }]);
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
  it("at the pickup, then every 5 minutes however long the debate runs, and only when a check asks", async () => {
    expect(RETURNING_COMPANY_LOOK_EVERY_MS).toBe(5 * MINUTE);
    const w = world({ lineUp: [OWN.model, ALPHA.model] });
    w.answers.set("alpha", "UNSENT");
    const watch = w.pickup();
    await settle();
    // A check starts every half minute for 80 minutes.
    for (let minute = 0; minute <= 80; minute += 0.5) { w.at(minute); expect(watch.reachableNow()).toEqual([]); await settle(); }
    expect(w.asked.map(({ minute }) => minute)).toEqual(Array.from({ length: 17 }, (_, at) => at * 5));
    // No check for an hour: nothing is asked by itself, and one look when the next check starts.
    w.at(150);
    await settle();
    expect(w.asked).toHaveLength(17);
    watch.reachableNow();
    await settle();
    expect(w.asked.map(({ minute }) => minute).slice(17)).toEqual([150]);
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
    for (const wrong of [{ modelId: "another-model" }, { maker: "Another company" }]) {
      const other = world({ lineUp: [OWN.model, ALPHA.model] });
      other.rows.push({ ...other.row(ALPHA, "HEALTHY", null, START), ...wrong });
      const otherWatch = other.pickup();
      await settle();
      expect(otherWatch.reachableNow(), JSON.stringify(wrong)).toEqual([]);
    }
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

  it("nobody is looked for in the name of a debate its person deleted, nor when that cannot be read", async () => {
    let stays: () => Promise<boolean> = async () => true;
    const w = world({ lineUp: [OWN.model, ALPHA.model], stays: (runId) => { expect(runId).toBe(RUN); return stays(); } });
    const watch = w.pickup({ knownAs: "a step" });
    await settle();
    expect(w.asked).toHaveLength(1);
    for (const [minute, answer] of [[5, async () => false], [10, async () => { throw new Error("down"); }]] as const) {
      stays = answer;
      w.at(minute);
      watch.reachableNow();
      await settle();
      expect(w.asked).toHaveLength(1);
    }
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

describe("when an AI last answered, for every debate of the runner", () => {
  const OTHER_RUN = "22222222-2222-4222-8222-222222222222";
  const since = (minutes: number) => () => START + minutes * MINUTE;

  it("is the moment the newest answered call left: a look's, the site's record, or a check's of any debate; never an older one again", async () => {
    const w = world({ lineUp: [OWN.model, ALPHA.model] });
    w.rows.push(w.row(ALPHA, "HEALTHY", null, START - 4 * MINUTE));
    const watch = w.pickup();
    const other = w.pickup({ runId: OTHER_RUN });
    await settle();
    expect([watch, other].map((one) => one.reachableNow()[0]!.seenAt)).toEqual([START - 4 * MINUTE, START - 4 * MINUTE]);
    w.companies.answered("alpha-twin", START + 3 * MINUTE);
    w.companies.answered("alpha", START + 2 * MINUTE);
    w.companies.answered("nobody", START + 9 * MINUTE);
    expect([watch, other].map((one) => one.reachableNow()[0]!.seenAt)).toEqual([START + 3 * MINUTE, START + 3 * MINUTE]);
  });

  it("is named only once its gate's answer, up to a second old, shows the call that was answered", async () => {
    const waited: { ms: number; over: () => void }[] = [];
    const w = world({ lineUp: [OWN.model, ALPHA.model], pause: (ms) => new Promise((over) => { waited.push({ ms, over }); }) });
    w.answers.set("alpha", "UP");
    const watch = w.pickup();
    await settle();
    expect([w.asked.length, watch.reachableNow()]).toEqual([1, []]);
    expect(waited.every(({ ms }) => ms > 1_000)).toBe(true);
    waited.forEach(({ over }) => { over(); });
    await settle();
    expect(refs(watch.reachableNow())).toEqual(["alpha"]);
  });

  it("one that failed since is not named; it is looked for in its turn, and an answer or a record from before the failure brings it back to nobody", async () => {
    const w = world({ lineUp: [OWN.model, ALPHA.model] });
    w.answers.set("alpha", "UP");
    const watch = w.pickup();
    await settle();
    // Another debate's call failed at minute 4; at 5 its look is due, and the site's record of an answer is still fresh but older than the failure.
    w.rows.push(w.row(ALPHA, "HEALTHY", null, START + 3.5 * MINUTE));
    w.at(4.5);
    expect(watch.reachableNow(since(4))).toEqual([]);
    w.companies.answered("alpha", START + 3 * MINUTE);
    expect(watch.reachableNow(since(4))).toEqual([]);
    w.answers.set("alpha", "DOWN");
    w.at(5);
    expect(watch.reachableNow(since(4))).toEqual([]);
    await settle();
    expect(w.asked.map(({ minute }) => minute)).toEqual([0, 5]);
    expect(watch.reachableNow(since(4))).toEqual([]);
    w.answers.set("alpha", "UP");
    w.at(15);
    watch.reachableNow(since(4));
    await settle();
    expect(watch.reachableNow(since(4)).map(({ seenAt }) => seenAt)).toEqual([START + 15 * MINUTE]);
    // Another debate's answered check is news as well, at once.
    expect(watch.reachableNow(since(16))).toEqual([]);
    w.companies.answered("alpha", START + 17 * MINUTE);
    expect(refs(watch.reachableNow(since(16)))).toEqual(["alpha"]);
  });

  it("is asked by the debate's id: its newest pickup answers, nobody once that ended, and one debate's drop-out is no other's", async () => {
    const w = world({ lineUp: [OWN.model, ALPHA.model] });
    w.answers.set("alpha", "UP");
    const first = w.pickup();
    const other = w.pickup({ runId: OTHER_RUN });
    await settle();
    const now = (run: string) => refs(w.companies.reachableIn(run, since(-1)));
    expect([now(RUN), now(OTHER_RUN), now("a debate nobody picked up")]).toEqual([["alpha"], ["alpha"], []]);
    w.companies.droppedOut(RUN, "alpha");
    expect([now(RUN), now(OTHER_RUN)]).toEqual([[], ["alpha"]]);
    const second = w.pickup();
    await settle();
    first.ended();
    expect(now(RUN)).toEqual(["alpha"]);
    second.ended();
    other.ended();
    expect([now(RUN), now(OTHER_RUN)]).toEqual([[], []]);
    w.companies.droppedOut(RUN, "alpha");
  });
});

describe("a step after the run", () => {
  it("has a watch of its own beside the run's, by the name it is known as: either's end or drop-out is not the other's", async () => {
    const w = world({ lineUp: [OWN.model, ALPHA.model] });
    w.answers.set("alpha", "UP");
    const run = w.pickup();
    const step = w.pickup({ knownAs: "step" });
    await settle();
    const now = (name: string) => refs(w.companies.reachableIn(name, () => START - 1));
    expect([now(RUN), now("step")]).toEqual([["alpha"], ["alpha"]]);
    w.companies.droppedOut("step", "alpha");
    expect([now(RUN), now("step")]).toEqual([["alpha"], []]);
    step.ended();
    expect(now(RUN)).toEqual(["alpha"]);
    run.ended();
    expect(now(RUN)).toEqual([]);
  });

  it("can wait for its first look: over once every AI asked answered, at once when there is nobody to look for", async () => {
    const w = world({ lineUp: [OWN.model, ALPHA.model] });
    w.answers.set("alpha", "UP");
    const watch = w.pickup();
    await watch.firstLook;
    expect(refs(watch.reachableNow())).toEqual(["alpha"]);
    await w.pickup({ envelopeBasis: receipt(false) }).firstLook;
    w.failReads(true);
    await w.pickup({ knownAs: "unread" }).firstLook;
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

describe("a probe is never made through a gate that could stop for it", () => {
  const lineUp = [OWN.model, ALPHA.model];
  /** The AIs asked at the pickup, with the gate answering `read`. */
  const askedWith = async (read: (gate: string) => Promise<PreviewGateState>): Promise<number> => {
    const w = world({ lineUp });
    w.answers.set("alpha", "UP");
    w.gate(read);
    const watch = w.pickup();
    await settle();
    expect(watch.reachableNow()).toHaveLength(w.asked.length);
    // Not asked is not an answer: nothing is recorded, so nobody reads "away" from it.
    expect(w.rows).toHaveLength(w.asked.length * 2);
    return w.asked.length;
  };

  it("not from the figure of any count the gate halts for, or of its refusals of a day, and up to one below it", async () => {
    expect(PROBE_NOT_FROM).toEqual({ unsent_streak: 2, undelivered_streak: 2, vendor_cost_unreported_streak: 2, today_refused_or_lost: 2,
      today_unbilled_releases: 50 });
    for (const [count, from] of Object.entries(PROBE_NOT_FROM)) {
      expect(await askedWith(async (gate) => gateIs(gate, {}, { [count]: from - 1 })), `${count} below`).toBe(1);
      expect(await askedWith(async (gate) => gateIs(gate, {}, { [count]: from })), `${count} at`).toBe(0);
      expect(await askedWith(async (gate) => gateIs(gate, {}, { [count]: from + 1 })), `${count} above`).toBe(0);
    }
  });

  it("calls sent and not answered are no such count, however many the gate's day holds: another company's are no news of this one", async () => {
    for (const booked of [1, 7]) expect(await askedWith(async (gate) => gateIs(gate, {}, { today_booked_max: booked }))).toBe(1);
  });

  it("an AI that left six probes in a row unanswered is asked once an hour until it answers anybody; the others at every look", async () => {
    const w = world({ lineUp: [OWN.model, ALPHA.model, BETA.model] });
    w.answers.set("beta", "UNSENT");
    const watch = w.pickup();
    const looksUntil = async (from: number, to: number): Promise<void> => {
      for (let minute = from; minute <= to; minute += 1) { w.at(minute); watch.reachableNow(); await settle(); }
    };
    await looksUntil(0, 130);
    const minutesOf = (ref: string): number[] => w.asked.filter((one) => one.ref === ref).map(({ minute }) => minute);
    expect(minutesOf("alpha")).toEqual([0, 5, 10, 15, 20, 25, 85]);
    // A refusal without a charge is held by the gate's own counts, which stand at none here.
    expect(minutesOf("beta")).toHaveLength(27);
    // Somebody's call to it is answered, then its probe is not: counted from one again, so the looks after it ask too.
    w.at(131);
    w.companies.answered("alpha", START + 131 * MINUTE);
    const other = w.companies.pickup({ runId: "22222222-2222-4222-8222-222222222222", envelopeBasis: receipt(true), panel: [{ maker: OWN.maker }] });
    for (let minute = 131; minute <= 160; minute += 1) { w.at(minute); other.reachableNow(); await settle(); }
    expect(minutesOf("alpha").slice(7)).toEqual([131, 136, 141, 146, 151, 156]);
    w.answers.set("alpha", "UP");
    for (let minute = 161; minute <= 220; minute += 1) { w.at(minute); other.reachableNow(); await settle(); }
    expect(minutesOf("alpha").slice(13)).toEqual([216]);
    expect(refs(other.reachableNow())).toEqual(["alpha"]);
  });

  it("nor when the gate is not open, is another gate, or does not answer, nor for an AI with no gate", async () => {
    const halted = { state: "halted", reason: "provider_unreachable", halted_at: "2026-01-05T09:00:00.000000+00:00", window_open: false };
    expect(await askedWith(async (gate) => gateIs(gate, halted))).toBe(0);
    expect(await askedWith(async (gate) => gateIs(gate, { state: "initialized" }))).toBe(0);
    // Active, but past the days it was opened for: the next call would halt it.
    expect(await askedWith(async (gate) => gateIs(gate, { window_open: false }))).toBe(0);
    expect(await askedWith(async () => gateIs("another-gate"))).toBe(0);
    expect(await askedWith(async () => { throw new Error("made-up: the gate did not answer"); })).toBe(0);
    const w = world({ lineUp, gates: { alpha: null } });
    w.pickup();
    await settle();
    expect([w.asked, w.gateReads]).toEqual([[], []]);
  });

  it("one probe at a time through one gate, each after a read of its own; a hanging one holds up that gate alone", async () => {
    const w = world({ lineUp: [OWN.model, ALPHA.model, ALPHA_SMALL.model, BETA.model], gates: { alpha: "shared", "alpha-small": "shared", beta: "other" } });
    // The shared gate stands at one; a probe through it that never reaches the vendor adds one.
    w.gate(async (gate) => gateIs(gate, {}, { unsent_streak: gate === "shared" ? 1 + w.asked.filter(({ ref }) => ref !== "beta").length : 0 }));
    w.answers.set("alpha", "UNSENT");
    w.answers.set("beta", "UP");
    const watch = w.pickup();
    await settle();
    expect(w.gateReads.filter((gate) => gate === "shared")).toHaveLength(2);
    expect(w.asked.map(({ ref }) => ref).sort()).toEqual(["alpha", "beta"]);
    expect(refs(watch.reachableNow())).toEqual(["beta"]);
    const hangs = world({ lineUp: [OWN.model, ALPHA.model, ALPHA_SMALL.model, BETA.model], gates: { alpha: "shared", "alpha-small": "shared", beta: "other" } });
    hangs.answers.set("alpha", "HANGS");
    hangs.answers.set("beta", "UP");
    hangs.pickup();
    await settle();
    expect(hangs.asked.map(({ ref }) => ref).sort()).toEqual(["alpha", "beta"]);
  });

  it("then somebody else's answer since the look before tells, however long ago in that time; an older one does not", async () => {
    const w = world({ lineUp });
    // An answer from before the pickup, no longer fresh, is no news.
    w.rows.push(w.row(ALPHA, "HEALTHY", null, START - 6 * MINUTE));
    w.gate(async (gate) => gateIs(gate, {}, { unsent_streak: 2 }));
    const watch = w.pickup();
    await settle();
    expect(watch.reachableNow()).toEqual([]);
    w.at(5);
    watch.reachableNow();
    await settle();
    expect(watch.reachableNow()).toEqual([]);
    // Somebody's Start asks at minute 7 and is answered; the next look is at 15.
    w.rows.push(w.row(ALPHA, "HEALTHY", null, START + 7 * MINUTE));
    w.at(15);
    watch.reachableNow();
    await settle();
    expect([refs(watch.reachableNow()), w.asked]).toEqual([["alpha"], []]);
  });
});

describe("the end of an old release", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("waits for a probe while it is short, and for a hanging one two minutes at most", async () => {
    expect(PROBE_HOLDS_RELEASE_MS).toBe(2 * MINUTE);
    const calls = createModelCallCounter();
    let answer!: (word: string) => void;
    const short = countedBriefly(calls, () => new Promise<string>((resolve) => { answer = resolve; }));
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(calls.count()).toBe(1);
    answer("OK");
    expect(await short).toBe("OK");
    expect(calls.count()).toBe(0);
    await expect(countedBriefly(calls, async () => { throw new Error("made-up"); })).rejects.toThrow("made-up");
    expect(calls.count()).toBe(0);

    // A drained release under a probe that never answers: retired at its next read after the two minutes.
    let retiredAfter: number | null = null;
    const began = Date.now();
    void countedBriefly(calls, () => new Promise(() => undefined));
    const retirement = startRunnerRetirement({
      releaseKey: "made-up", executions: { count: () => 0 }, calls, signal: createRunnerRetirementSignal(), stopWorker: async () => undefined,
      store: { readFacts: async () => ({ state: "DRAINING", frontPairStopped: true, openWork: 0, retireRequested: false }), setAsideOpenWork: async () => 0 },
      log: () => undefined, announce: () => undefined, emit: () => { retiredAfter = Date.now() - began; }
    });
    await vi.advanceTimersByTimeAsync(2 * MINUTE - 1);
    expect(retiredAfter).toBeNull();
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    retirement.stop();
    expect(retiredAfter).not.toBeNull();
    expect(retiredAfter).toBeLessThanOrEqual(3 * MINUTE);
  });
});
