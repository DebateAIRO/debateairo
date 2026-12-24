/**
 * A step done after a one-company run ended (its dig's rewrite, the levels and main-answer versions after it, its report, the check of a
 * public dig): an AI of another company that can be reached again takes over the checks, the company keeps writing
 * (apps/runner/src/final-step-backups.ts). The noticing and the book of how such AIs are asked are the runner's own, over a clock, a
 * store and gates the cases drive. Every AI, company and gate is made up.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderCallFailedError, type PreviewGateState, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway, type ProviderProbeObservation } from "@debateai/providers";
import { writePathRewrite } from "@debateai/story";
import { computeStructuralCeilingBasis, debateShapePolicyStartValues, resolveDebateShapeV2 } from "@debateai/register";
import { createCallScheduler } from "../../apps/runner/src/call-scheduler.js";
import { RETURNED_LOOK_WAIT_MS, checkedStepSeatsOf, configuredStepRoles, finalStepSeatsOf } from "../../apps/runner/src/final-step-backups.js";
import { createOtherCompanyCheckers } from "../../apps/runner/src/other-company-checkers.js";
import { digCheckMakersOfRun, publicReportRoles } from "../../apps/runner/src/public-contribution.js";
import { createReturningCompanies } from "../../apps/runner/src/returning-companies.js";

const RUN = "11111111-1111-4111-8111-111111111111";
const OWN_WRITER = { providerRef: "own-writer", maker: "Own company", model: "own-writer-model" };
const OWN_CHECKER = { providerRef: "own-checker", maker: "Own company", model: "own-checker-model" };
const ALPHA = { providerRef: "alpha", maker: "Alpha", model: "alpha-model" };
const BETA = { providerRef: "beta", maker: "Beta", model: "beta-model" };
const TARGETS = [ALPHA, BETA, OWN_WRITER, OWN_CHECKER];
const PANEL = [OWN_WRITER, OWN_CHECKER].map((ai) => ({ provider_ref: ai.providerRef, model_id: ai.model, maker: ai.maker }));

const receipt = (oneCompany: boolean): unknown => {
  const minted = resolveDebateShapeV2(debateShapePolicyStartValues(), "plus", { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard",
    paths: 3, pathsSource: "MENU" }, 2);
  return computeStructuralCeilingBasis({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1,
    maxCooldownHoldsPerRun: 2, branchingFactor: 2, compositionSegmentCap: 3, fixedOrgansPerComposition: 5, reviewerCallsPerNode: 1,
    synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, panelSize: 2, depth: 1, shapeV2: oneCompany ? { ...minted, graders: 0, closeCallExtraGraders: 0 } : minted,
    ...(oneCompany ? { oneCompany: true as const } : {}) });
};

/** One runner: its noticing, its book and the roles of its later steps. `up`: whose company answers; `count`: a gate's calls that never arrived. */
function runner(options: Readonly<{ oneCompany?: boolean; up?: readonly string[]; hangs?: boolean; unreadRun?: boolean; oneModel?: boolean }> = {}) {
  const up = new Set(options.up ?? []);
  const count = new Map<string, number>();
  const probed: string[] = [];
  const calls: Readonly<{ ref: string; request: ProviderCallRequest }>[] = [];
  const failing = new Set<string>();
  const rows: ProviderProbeObservation[] = [];
  const reads: string[] = [];
  const subjects = { subjectOf: (ref: string) => ({ model: TARGETS.find((ai) => ai.providerRef === ref)!.model, vendor: "made-up", gate: `gate-of-${ref}` }) };
  const gateState = async (gate: string): Promise<PreviewGateState> => ({ provider: gate, state: "active", windowOpen: true, counts: {
    unsent_streak: count.get(gate) ?? 0, undelivered_streak: 0, vendor_cost_unreported_streak: 0, today_refused_or_lost: 0, today_booked_max: 0,
    today_unbilled_releases: 0 } } as unknown as PreviewGateState);
  const companies = createReturningCompanies({ targets: TARGETS, seatedModelsOf: () => TARGETS.map((ai) => ai.model), subjects, gateState, pause: async () => undefined,
    probes: { readLatest: async (refs) => rows.filter((row) => refs.includes(row.providerRef)), record: async (row) => { rows.push(row); } },
    scheduler: createCallScheduler({ policy: { perDebate: 12, perModelPerDebate: 3, perModelPerRunner: { default: 50 } } }),
    observe: async (ai): Promise<ProviderProbeObservation> => {
      probed.push(ai.providerRef);
      if (options.hangs === true) return new Promise<never>(() => undefined);
      const healthy = up.has(ai.providerRef);
      return { probeEvidenceRef: `row-${String(rows.length)}`, providerRef: ai.providerRef, maker: ai.maker, state: healthy ? "HEALTHY" : "ABSENT",
        modelId: healthy ? ai.model : null, failureCode: healthy ? null : "PROVIDER_PROBE_TIMED_OUT", probedAt: new Date(Date.now()) } as ProviderProbeObservation;
    } });
  const checkers = createOtherCompanyCheckers({ back: companies, subjects, readGate: gateState });
  const gatewayOf = (ai: typeof ALPHA): ProviderGateway => ({ call: async (request) => {
    calls.push({ ref: ai.providerRef, request });
    if (failing.has(ai.providerRef)) throw new ProviderCallFailedError(new Error("not reached"), 1, "TIMED_OUT", "ledger:lost");
    const draft = request.role === "SYNTHESIZER";
    return Object.freeze({ rawArtifactRef: `artifact-${String(calls.length)}`, ledgerEntryRef: `ledger-${String(calls.length)}`, provider: "openai-compatible-http" as const,
      model: ai.model, maker: ai.maker, modelVersion: "1", content: draft ? DRAFT : AGREES }) as ProviderCallResult;
  } });
  const roles = configuredStepRoles({ members: TARGETS.map((ai) => ({ provider: gatewayOf(ai), providerRef: ai.providerRef, maker: ai.maker })), targets: TARGETS,
    pool: { query: async (sql: string) => { reads.push(sql);
      if (options.unreadRun === true && reads.length > 1) throw new Error("made-up database failure");
      return { rows: [{ basis: receipt(options.oneCompany !== false), panel: options.oneModel === true ? PANEL.slice(0, 1) : PANEL }] }; } } as never,
    returned: { companies, checkers } });
  return { roles, companies, checkers, probed, calls, failing, count, rows, up };
}
const DRAFT = JSON.stringify({ line: "A new line.", summary: "A new summary.", what_changed: [{ text: "It changed.", rests_on: ["P1"] }], fate: "HELD_UP", view: null, dig_paths: [] });
const AGREES = JSON.stringify({ satisfied: true, part: null, problem: null });
const seatsOf = (made: ReturnType<typeof runner>) => checkedStepSeatsOf(made.roles, RUN, false, "alpha", "beta");
const refsOf = (seats: Readonly<{ checker: Readonly<{ providerRef: string }> | null; oneCompany: Readonly<{ checkerBackups?: Readonly<{ candidates: readonly Readonly<{ providerRef: string }>[] }> }> }>) =>
  [seats.checker?.providerRef, ...seats.oneCompany.checkerBackups?.candidates.map((candidate) => candidate.providerRef) ?? []];

describe("who checks a step done after a one-company run ended", () => {
  it("another company back: its AI heads the checks, the company's own checker is last, and the company keeps writing", async () => {
    const made = runner({ up: ["alpha"] });
    const seats = await seatsOf(made);
    expect(seats.writer?.providerRef).toBe("own-writer");
    expect(seats.backupCandidates.map((candidate) => candidate.providerRef)).toEqual(["own-writer", "own-checker"]);
    expect(refsOf(seats)).toEqual(["alpha", "own-checker"]);
    expect(seats.oneCompany).toMatchObject({ backupSameCompany: true, checkerBackups: { sameCompany: true } });
    expect(made.probed).toEqual(["alpha", "beta"]);
  });

  it("nobody back: the company's own seats, with no backup checker, as when nobody looks", async () => {
    const made = runner();
    const seats = await seatsOf(made);
    const plain = await finalStepSeatsOf(made.roles, RUN, false, "alpha", "beta");
    expect([seats.writer, seats.checker, seats.backupCandidates, seats.backupMakers, seats.oneCompany])
      .toEqual([plain.writer, plain.checker, plain.backupCandidates, plain.backupMakers, plain.oneCompany]);
    expect(refsOf(seats)).toEqual(["own-checker"]);
    expect(refsOf(seats.resumedFrom(null))).toEqual(["own-checker"]);
  });

  it("a run of several companies: the configured writer and checker, and nobody is looked for", async () => {
    const made = runner({ oneCompany: false, up: ["alpha", "beta"] });
    const seats = await seatsOf(made);
    expect([seats.writer?.providerRef, seats.checker?.providerRef, seats.oneCompany]).toEqual(["alpha", "beta", {}]);
    expect(made.probed).toEqual([]);
  });

  it("steps close to each other share one probe: the second reads the record the first one wrote", async () => {
    const made = runner({ up: ["alpha"] });
    (await seatsOf(made)).over();
    expect(refsOf(await seatsOf(made))).toEqual(["alpha", "own-checker"]);
    expect(made.probed).toEqual(["alpha", "beta"]);
  });

  it("a gate that counts calls which never arrived is asked nothing: neither a probe nor a check", async () => {
    const made = runner({ up: ["alpha"] });
    made.count.set("gate-of-alpha", 2);
    made.count.set("gate-of-beta", 2);
    expect(refsOf(await seatsOf(made))).toEqual(["own-checker"]);
    expect(made.probed).toEqual([]);
  });

  it("the run cannot be read a second time: the company's own seats, and the step goes on", async () => {
    expect(refsOf(await seatsOf(runner({ up: ["alpha"], unreadRun: true })))).toEqual(["own-checker"]);
  });

  it("once the step is over its AI is no longer asked in its name", async () => {
    const made = runner({ up: ["alpha"] });
    const seats = await seatsOf(made);
    seats.over();
    await expect(seats.checker!.provider.call({ providerRef: "alpha" } as ProviderCallRequest)).rejects.toMatchObject({ code: "PROVIDER_CALL_FAILED" });
    expect(made.calls).toEqual([]);
  });

  describe("a vendor that leaves the probe hanging", () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });
    it("holds the step for half a minute, no longer; its own company then checks", async () => {
      let ready = false;
      const asked = seatsOf(runner({ hangs: true })).then((seats) => { ready = true; return seats; });
      await vi.advanceTimersByTimeAsync(RETURNED_LOOK_WAIT_MS - 1);
      expect(ready).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(refsOf(await asked)).toEqual(["own-checker"]);
    });
  });

  it("a later try: who already answered a check of the step comes first, an AI gone again too, asked for nothing but its record", async () => {
    const made = runner({ up: ["alpha"] });
    const seats = await seatsOf(made);
    const book = (...refs: readonly string[]) => ({ answeredBy: (matches: (key: string, contract: string | null, contractHash: string | null) => boolean) =>
      matches("INVESTIGATION_REPORT:ANSWER_CHECK:1", null, null) && matches("PATH_REWRITE:CHECKER:2:BACKUP", null, null) && matches("PATH_CLIMB:CHECKER:1", null, null)
        && matches("ANSWER_UPDATE:ANSWER_CHECK:1", null, null) && matches("INVESTIGATION_REPORT:STORY_CHECK:1", null, null)
        && !matches("PATH_REWRITE:WRITER:1", null, null) && !matches("INVESTIGATION_REPORT:ANSWER:1", null, null) ? refs : [] });
    expect(refsOf(seats.resumedFrom(book()))).toEqual(["alpha", "own-checker"]);
    expect(refsOf(seats.resumedFrom(book("own-checker")))).toEqual(["own-checker", "alpha"]);
    const gone = seats.resumedFrom(book("beta"));
    expect(refsOf(gone)).toEqual(["beta", "alpha", "own-checker"]);
    await expect(gone.checker!.provider.call({ providerRef: "beta" } as ProviderCallRequest)).rejects.toMatchObject({ code: "PROVIDER_CALL_FAILED" });
    expect(made.calls).toEqual([]);
  });
});

describe("the check of a one-company dig on a public debate, and a public debate's report", () => {
  it("the returned AIs first, then the company's; asked for only when the dig is of one company", async () => {
    const made = runner({ up: ["alpha"] });
    const back = async () => (await made.roles.returnedFor!(RUN)).checkers;
    expect((await digCheckMakersOfRun(made.roles, RUN, () => [], back)).map((maker) => maker.providerRef)).toEqual(["alpha", "own-checker", "own-writer"]);
    const several = runner({ oneCompany: false, up: ["alpha"] });
    let looked = 0;
    await digCheckMakersOfRun(several.roles, RUN, () => [], async () => { looked += 1; return []; });
    expect(looked).toBe(0);
  });

  it("a public report looks for the companies missing in the debate it is about, not in its carrier's run", async () => {
    const made = runner({ up: ["alpha"] });
    const asked: string[] = [];
    const roles = publicReportRoles({ ...made.roles, returnedFor: async (runId: string) => { asked.push(runId); return made.roles.returnedFor!(runId); } },
      { query: async () => ({ rows: [{ run_id: RUN }] }) } as never,
      new Map([["report", { carrier_run_id: "carrier", publication_ref: "publication" } as never]]));
    expect(refsOf(await checkedStepSeatsOf(roles, "carrier", false, "alpha", "beta"))).toEqual(["alpha", "own-checker"]);
    expect(asked).toEqual([RUN]);
  });
});

describe("a whole rewrite of a one-company dig, once another company is back", () => {
  const rewrite = async (made: ReturnType<typeof runner>) => {
    const seats = await seatsOf(made);
    const written = await writePathRewrite({ runId: RUN, subjectItemId: "path-climb:x", contractHash: "hash", maxRounds: 2, family: "PATH_CLIMB",
      writer: seats.writer!, checker: seats.checker!, backupCandidates: seats.backupCandidates, backupMakers: seats.backupMakers, ...seats.oneCompany,
      material: { writer: [{ name: "path", content: "A path." }],
        checkerOf: (candidate: unknown) => [{ name: "path", content: "A path." }, { name: "rewrite", content: JSON.stringify(candidate) }],
        index: { pointRefs: new Set(["P1"]), digPathRefs: [], personWords: false } },
      send: (maker, request) => maker.provider.call(request), guard: async (packet) => packet, log: () => undefined });
    return { outcome: written.outcome.outcome, checkedBy: written.rounds.at(-1)?.checker?.lineage.maker, calls: made.calls.map((call) => [call.request.callSiteKey, call.ref]) };
  };

  it("its AI checks what the company wrote", async () => {
    expect(await rewrite(runner({ up: ["alpha"] }))).toEqual({ outcome: "READY", checkedBy: "Alpha",
      calls: [["PATH_CLIMB:WRITER:1", "own-writer"], ["PATH_CLIMB:CHECKER:1", "alpha"]] });
  });

  it("its AI is gone when the check comes: one call and no second, the other returned company's asked next, the company's own last", async () => {
    const made = runner({ up: ["alpha", "beta"] });
    made.failing.add("alpha");
    expect(await rewrite(made)).toEqual({ outcome: "READY", checkedBy: "Beta",
      calls: [["PATH_CLIMB:WRITER:1", "own-writer"], ["PATH_CLIMB:CHECKER:1", "alpha"], ["PATH_CLIMB:CHECKER:1:BACKUP", "beta"]] });
    const both = runner({ up: ["alpha", "beta"] });
    both.failing.add("alpha").add("beta");
    expect(await rewrite(both)).toEqual({ outcome: "READY", checkedBy: "Own company",
      calls: [["PATH_CLIMB:WRITER:1", "own-writer"], ["PATH_CLIMB:CHECKER:1", "alpha"], ["PATH_CLIMB:CHECKER:1:BACKUP", "beta"], ["PATH_CLIMB:CHECKER:1:BACKUP", "own-checker"]] });
  });

  it("a company with one model: that model checks its own draft when nobody else can", async () => {
    const made = runner({ up: ["alpha"], oneModel: true });
    made.failing.add("alpha");
    expect(await rewrite(made)).toEqual({ outcome: "READY", checkedBy: "Own company",
      calls: [["PATH_CLIMB:WRITER:1", "own-writer"], ["PATH_CLIMB:CHECKER:1", "alpha"], ["PATH_CLIMB:CHECKER:1:BACKUP", "own-writer"]] });
  });

  it("its gate counts a call that never arrived by then: that AI is not asked at all, and the company's own checks", async () => {
    const made = runner({ up: ["alpha"] });
    const seats = made.roles.returnedFor!;
    const roles = { ...made.roles, returnedFor: async (runId: string) => { const back = await seats(runId); made.count.set("gate-of-alpha", 1); return back; } };
    expect(await rewrite({ ...made, roles })).toEqual({ outcome: "READY", checkedBy: "Own company",
      calls: [["PATH_CLIMB:WRITER:1", "own-writer"], ["PATH_CLIMB:CHECKER:1:BACKUP", "own-checker"]] });
  });

  it("nobody back: the company's own checker, and no backup site", async () => {
    expect(await rewrite(runner())).toEqual({ outcome: "READY", checkedBy: "Own company",
      calls: [["PATH_CLIMB:WRITER:1", "own-writer"], ["PATH_CLIMB:CHECKER:1", "own-checker"]] });
  });
});

describe("where the runner composes these steps", () => {
  const STEPS = ["= composePathRewrite({", "= composeInvestigationClose({"];
  it.each([["apps/runner/src/main.ts", [...STEPS, "= composePublicReport({"]], ["tools/preview-practice/practice-runner-composition.ts", STEPS]] as const)("%s: each of them looks for the companies that are back", (file, steps) => {
    const source = readFileSync(resolve(import.meta.dirname, "../..", file), "utf8");
    for (const composed of steps) {
      const at = source.indexOf(composed);
      expect(at, composed).toBeGreaterThan(-1);
      expect(source.slice(at, source.indexOf("});", at)), composed).toContain("...returnedForLater");
    }
  });
});
