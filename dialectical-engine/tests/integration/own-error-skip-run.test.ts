// The owner's choice (an error of our own in one AI's turn): end to end, the REAL WalkingSkeletonRunner composed as main.ts
// composes it on the preview (tests/support/preview-debate-harness.ts), against the scripted gates, on a migrated embedded
// PostgreSQL. Our own error is raised inside one turn's call, before the vendor is asked, through the harness's `reword` seam
// (the layer above every target's gateway), as a check of ours that refuses a prompt does. Integration suites are skipped by
// the CI gate: run this file by hand, alone.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { migrate } from "@debateai/db";
import { TEAM_ALARM_KIND, TypedDomainError } from "@debateai/kernel";
import { PREVIEW_PROVIDER_REF_MODELS, ProviderContentUnacceptedError, type ProviderCallRequest } from "@debateai/providers";
import { JudgeContentRefusedError } from "@debateai/judgement";
import {
  DEEPSEEK, HAIKU, OWNER_CALL_CONCURRENCY, PANEL_REFS, RUN_RESILIENCE, previewDebateHarness, type AdmittedRun
} from "../support/preview-debate-harness.js";
import type { GateOverride, GateRequest } from "../support/preview-gate-stubs.js";
import { scriptedAnswers } from "../support/scripted-answers.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { admittedPathsRun, composedPathsRunner, refusedPathsRun, runPathsDebate } from "../support/paths-run-harness.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { seatBaseCallSiteKey } from "@debateai/serve";
import { ONE_AI_SKIPPED_OWN_ERROR } from "../../apps/runner/src/own-error-skip.js";
import { OWN_ERROR_HALT_REASON } from "../../apps/runner/src/story-snapshot.js";

let database: TestDatabase;
/** A path debate's owner (its content is sealed): path debates are argued only for an encrypted owner. */
let owner: StoryEncryptedOwner | undefined;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
}, 600_000);
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(stubClosers.splice(0).map((close) => close()));
});
afterAll(async () => {
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
  await database?.stop();
});

/** Depth 2, two makers: two roots, two replies each in round 1, their replies in round 2, two cross-exchanges. */
const TWO_MAKERS = [
  PANEL_REFS.find((ref) => PREVIEW_PROVIDER_REF_MODELS[ref] === DEEPSEEK)!,
  PANEL_REFS.find((ref) => PREVIEW_PROVIDER_REF_MODELS[ref] === HAIKU)!
];
/** Root 0's support reply in round 1. */
const REPLY_SITE = "JUDGE:defender:root0:r1:p0";
const REPLY_SITES = /^JUDGE:(defender|critic|cross-root):/u;
/** The round-1 support replies, one per first answer (so one per writing seat on two makers). */
const SUPPORT_R1 = /^JUDGE:defender:root\d+:r1:/u;
const OWN_CODE = "PROMPT_FRAME_MATERIAL_MALFORMED";

/**
 * Our own error in every turn whose call site `match` accepts, raised before the call reaches the vendor; every such turn is
 * listed in `met`, once per time it was met.
 */
function ownErrorAt(match: (callSiteKey: string) => boolean, met: string[], code = OWN_CODE) {
  return (request: ProviderCallRequest): ProviderCallRequest => {
    if (!match(request.callSiteKey)) return request;
    met.push(request.callSiteKey);
    throw new TypedDomainError(code, "test-layer: a check of ours refused this turn's prompt");
  };
}

/** The team's alarm lines of this kind written while the test ran (console.warn is the journal's way out). */
function alarmsOf(warn: { mock: { calls: readonly (readonly unknown[])[] } }) {
  return warn.mock.calls.flatMap(([line]) => {
    try {
      const parsed = JSON.parse(String(line)) as Record<string, unknown>;
      return parsed.kind === TEAM_ALARM_KIND && parsed.alarm === ONE_AI_SKIPPED_OWN_ERROR ? [parsed] : [];
    } catch {
      return [];
    }
  });
}
const quietWarn = () => vi.spyOn(console, "warn").mockImplementation(() => undefined);

const rows = <T extends Record<string, unknown>>(sql: string, values: readonly unknown[]) =>
  database.pool.query<T>(sql, [...values]).then((result) => result.rows);
const liveNodes = async (runId: string) =>
  (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM core.node WHERE run_id=$1 AND generation_status <> 'stale'`, [runId]))[0]!.n;
/** The run's model-call rows at the sites `match` accepts (the vendor asked, answered or not). */
const callsAt = async (runId: string, match: (key: string) => boolean) =>
  (await harness.modelCalls(runId)).filter((call) => match(call.call_site_key));
/** Every call the runner sends past the `reword` seam, by call-site key, in order, before `inner` decides on it. */
const seeing = (seen: string[], inner: (request: ProviderCallRequest) => ProviderCallRequest) =>
  (request: ProviderCallRequest): ProviderCallRequest => {
    seen.push(request.callSiteKey);
    return inner(request);
  };
/** The calls that went on to the vendor after the first turn `skipped` accepts (that step's turns are all refused before the vendor). */
const paidAfterFirst = (seen: readonly string[], skipped: (key: string) => boolean): readonly string[] =>
  seen.slice(seen.findIndex(skipped) + 1).filter((key) => !skipped(key));
/**
 * What a debate that meets one error of ours in every turn of a step pays before it stops (two makers, depth 2): the calls sent
 * to the vendor in all (the skipped turns cost nothing: the error comes before the vendor). Before the skip rule existed, the
 * first such error ended the debate after 4 to 8 calls in all.
 *  - One call at a time, exact: every reply skipped, 6 (the two first answers, their panels and their reviews, as before the
 *    rule); every review skipped, 4 (as before the rule).
 *  - Calls together, the lane decides which calls start before the step's turns end, so these are bounds with headroom over
 *    what was seen (seven runs). Every reply skipped: 5 or 6. Every review skipped: 22 to 24, against 8 before the rule: the lane
 *    serves the first answers' reviews after the replies, and the step is known to be skipped only once both reviewers' turns
 *    were tried, so the replies and their panels are paid first. Deciding earlier would need the reviews tried earlier, which
 *    only a change of the lane's order could do; it is not changed here.
 */
type StopCounts = Readonly<{ skipsAtLeast: number; skipsAtMost: number; totalAtLeast: number; totalAtMost: number }>;
/** Both writing seats skipped stops the replies: the third reply (one at a time); together, the six reply turns may all have started. */
const EVERY_REPLY: Readonly<Record<string, StopCounts>> = {
  "one call at a time": { skipsAtLeast: 3, skipsAtMost: 3, totalAtLeast: 6, totalAtMost: 6 },
  "calls together": { skipsAtLeast: 3, skipsAtMost: 6, totalAtLeast: 4, totalAtMost: 8 }
};
/** Both reviewer seats (the two first answers' reviews) skipped stops the reviews. */
const EVERY_REVIEW: Readonly<Record<string, StopCounts>> = {
  "one call at a time": { skipsAtLeast: 2, skipsAtMost: 2, totalAtLeast: 4, totalAtMost: 4 },
  "calls together": { skipsAtLeast: 2, skipsAtMost: 2, totalAtLeast: 4, totalAtMost: 28 }
};
/**
 * A path debate (three paths, four makers, calls together) whose every reply meets one error of ours: 16 calls in all in every
 * run seen (the first answers, their panels and their reviews), never a path's own answer. Before the early stop: 23, the paths'
 * answers (writer and checker) among them. A bound with headroom, as the lane decides the order.
 */
const PATH_EVERY_REPLY_TOTAL_AT_MOST = 20;
/** Runs the work item to its end: the code of the failure it threw, or its result's kind. */
const ended = (composed: Awaited<ReturnType<typeof harness.previewRunner>>, debate: AdmittedRun): Promise<string> =>
  composed.runner.executeWorkItem(debate.workItemId)
    .then((result) => result.kind, (error: unknown) => String((error as { code?: unknown }).code));

describe("an error of ours in one AI's reply skips that reply; the debate goes on and the team is alarmed", () => {
  it.each([
    ["one call at a time", undefined],
    ["calls together", OWNER_CALL_CONCURRENCY]
  ] as const)("%s: the reply halts its branch at once, the answer is served, one alarm line", async (label, row) => {
    const debate = await harness.admittedRun(`own-error-reply-${label.replaceAll(" ", "-")}`, { panelRefs: TWO_MAKERS, depth: 2 });
    const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
    const met: string[] = [];
    const warn = quietWarn();
    const composed = await harness.previewRunner(gates, "resend", {
      ...(row === undefined ? {} : { callConcurrency: row }), reword: ownErrorAt((key) => key === REPLY_SITE, met)
    });
    const result = await harness.completedRun(composed, debate, gates);
    // Asked once and never again: no hold, no final retry, no backup.
    expect(met).toEqual([REPLY_SITE]);
    expect(composed.holdWaits).toEqual([]);
    expect(composed.holdRecords.filter((record) => record.callSiteKey === REPLY_SITE)).toEqual([
      expect.objectContaining({ kind: "ledger.could_not_do", state: "EXPANSION_HALTED", transportOutcome: "FAILED", holdUntil: null })
    ]);
    // The vendor was never asked for it, and nothing beneath it was asked.
    expect(await callsAt(debate.runId, (key) => key === REPLY_SITE || /^JUDGE:(defender|critic):root0:r2:p2(:|$)/u.test(key))).toEqual([]);
    // 2 roots, root 0's attack reply and its 2 replies (its support branch halted), root 1's 2 + 4, 2 cross-exchanges.
    expect(await liveNodes(debate.runId)).toBe(2 + 3 + 6 + 2);
    // The answer discloses the halted branch as it discloses an AI that could not answer, with the coded reason.
    const { answer } = await harness.servedAnswer(debate, result.answerId);
    expect(answer!.condition_mark_records.filter((record) => record.mark === "UNAUTHORED-BRANCH-HALTED")
      .map((record) => [record.call_site_key, record.reason, record.terminal_transport_outcome]))
      .toEqual([[REPLY_SITE, OWN_ERROR_HALT_REASON, "FAILED"]]);
    // One alarm line: the code, the step, the run, the site, the AI asked; never the error's words.
    const alarms = alarmsOf(warn);
    expect(alarms).toEqual([expect.objectContaining({
      code: OWN_CODE, step: "EXPANSION", runId: debate.runId, callSiteKey: REPLY_SITE, providerRef: expect.stringMatching(/^preview:/u)
    })]);
    expect(JSON.stringify(alarms)).not.toContain("test-layer");
  }, 600_000);

  it("a reviewer's turn: that point's review is given up as a reviewer that could not answer, and the answer is served", async () => {
    const debate = await harness.admittedRun("own-error-review", { panelRefs: TWO_MAKERS, depth: 2 });
    const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
    const reviewSites: string[] = [];
    const met: string[] = [];
    const warn = quietWarn();
    // The third point reviewed (a round-1 reply; the two roots are reviewed first): its reviewer's turn meets our error.
    const thirdReview = (key: string): boolean => {
      if (!key.startsWith("JUDGE:review:")) return false;
      if (!reviewSites.includes(key)) reviewSites.push(key);
      return reviewSites.indexOf(key) === 2;
    };
    const composed = await harness.previewRunner(gates, "resend", { reword: ownErrorAt(thirdReview, met) });
    const result = await harness.completedRun(composed, debate, gates);
    const site = reviewSites[2]!;
    expect(met).toEqual([site]);
    expect(composed.holdRecords.filter((record) => record.callSiteKey === site)).toEqual([
      expect.objectContaining({ state: "REVIEW_HALTED", transportOutcome: "FAILED" })
    ]);
    expect(await callsAt(debate.runId, (key) => key === site)).toEqual([]);
    const { answer } = await harness.servedAnswer(debate, result.answerId);
    expect(answer!.condition_mark_records.filter((record) => record.call_site_key === site)
      .map((record) => [record.mark === "HIDDEN-UNJUDGEABLE" || record.mark === "DERIVED-STANDING-UNREVIEWED", record.terminal_transport_outcome]))
      .toEqual([[true, "FAILED"]]);
    expect(alarmsOf(warn)).toEqual([expect.objectContaining({ code: OWN_CODE, step: "REVIEW", callSiteKey: site })]);
  }, 600_000);
});

describe("what still ends the debate, and when", () => {
  it.each([
    ["one call at a time", undefined],
    ["calls together", OWNER_CALL_CONCURRENCY]
  ] as const)("every reply meets our error (%s): the debate stops once both writing seats were skipped, on the first error", async (label, row) => {
    const debate = await harness.admittedRun(`own-error-every-reply-${label.replaceAll(" ", "-")}`, { panelRefs: TWO_MAKERS, depth: 2 });
    const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
    const met: string[] = [];
    const seen: string[] = [];
    const warn = quietWarn();
    const composed = await harness.previewRunner(gates, "resend", {
      ...(row === undefined ? {} : { callConcurrency: row }), reword: seeing(seen, ownErrorAt((key) => REPLY_SITES.test(key), met))
    });
    expect(await ended(composed, debate)).toBe(OWN_CODE);
    expect(new Set(met).size).toBe(met.length);
    expect(await callsAt(debate.runId, (key) => REPLY_SITES.test(key))).toEqual([]);
    expect(alarmsOf(warn).map((line) => line.callSiteKey)).toEqual(met);
    const after = paidAfterFirst(seen, (key) => REPLY_SITES.test(key));
    console.log(`COUNT every-reply ${label}: skips=${String(met.length)} paidAfterFirstSkip=${String(after.length)} total=${String(seen.filter((key) => !REPLY_SITES.test(key)).length)}`);
    const total = seen.filter((key) => !REPLY_SITES.test(key)).length;
    expect(met.length).toBeGreaterThanOrEqual(EVERY_REPLY[label]!.skipsAtLeast);
    expect(met.length).toBeLessThanOrEqual(EVERY_REPLY[label]!.skipsAtMost);
    expect(total).toBeGreaterThanOrEqual(EVERY_REPLY[label]!.totalAtLeast);
    expect(total).toBeLessThanOrEqual(EVERY_REPLY[label]!.totalAtMost);
  }, 600_000);

  it.each([
    ["one call at a time", undefined],
    ["calls together", OWNER_CALL_CONCURRENCY]
  ] as const)("every review meets our error (%s): the debate stops once both reviewer seats were skipped, on the first error", async (label, row) => {
    const debate = await harness.admittedRun(`own-error-every-review-${label.replaceAll(" ", "-")}`, { panelRefs: TWO_MAKERS, depth: 2 });
    const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
    const met: string[] = [];
    const seen: string[] = [];
    const warn = quietWarn();
    const isReview = (key: string): boolean => key.startsWith("JUDGE:review:");
    const composed = await harness.previewRunner(gates, "resend", {
      ...(row === undefined ? {} : { callConcurrency: row }), reword: seeing(seen, ownErrorAt(isReview, met))
    });
    expect(await ended(composed, debate)).toBe(OWN_CODE);
    expect(alarmsOf(warn).map((line) => line.step)).toEqual(met.map(() => "REVIEW"));
    const after = paidAfterFirst(seen, isReview);
    console.log(`COUNT every-review ${label}: skips=${String(met.length)} paidAfterFirstSkip=${String(after.length)} total=${String(seen.filter((key) => !isReview(key)).length)}`);
    const total = seen.filter((key) => !isReview(key)).length;
    expect(met.length).toBeGreaterThanOrEqual(EVERY_REVIEW[label]!.skipsAtLeast);
    expect(met.length).toBeLessThanOrEqual(EVERY_REVIEW[label]!.skipsAtMost);
    expect(total).toBeGreaterThanOrEqual(EVERY_REVIEW[label]!.totalAtLeast);
    expect(total).toBeLessThanOrEqual(EVERY_REVIEW[label]!.totalAtMost);
  }, 600_000);

  /**
   * The re-review's case: an error of ours that depends on the turn's own material. Only the two round-1 support replies meet it, one
   * per writing seat; the attack replies answer. Each AI had a turn that answers, so the debate goes on, however the calls finish:
   * the step is read in plan order, so root 0's attack reply (before root 1's support reply in the plan) counts before the second
   * skip does. Five fresh debates with calls together, and one call at a time.
   */
  it("only the support replies meet our error: the debate goes on, with calls together every time, and one call at a time", async () => {
    quietWarn();
    const runs: string[] = [];
    for (const [label, row] of [["together-0", OWNER_CALL_CONCURRENCY], ["together-1", OWNER_CALL_CONCURRENCY],
      ["together-2", OWNER_CALL_CONCURRENCY], ["together-3", OWNER_CALL_CONCURRENCY], ["together-4", OWNER_CALL_CONCURRENCY],
      ["serial", undefined]] as const) {
      const debate = await harness.admittedRun(`own-error-partial-${label}`, { panelRefs: TWO_MAKERS, depth: 2 });
      const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
      const met: string[] = [];
      const composed = await harness.previewRunner(gates, "resend", {
        ...(row === undefined ? {} : { callConcurrency: row }), reword: ownErrorAt((key) => SUPPORT_R1.test(key), met)
      });
      runs.push(`${label}:${await ended(composed, debate)}:${String(met.length)}`);
    }
    expect(runs).toEqual(["together-0:COMPLETED:2", "together-1:COMPLETED:2", "together-2:COMPLETED:2", "together-3:COMPLETED:2",
      "together-4:COMPLETED:2", "serial:COMPLETED:2"]);
  }, 900_000);

  /**
   * The third review's case: three makers, run resilience on. The replies to roots 0 and 1 meet our error (two writing seats); the
   * gate refuses the third seat's model once root 2's reply is asked, so that seat sits out: an AI that could not answer, not one
   * our error met. The step's cover keeps that seat, which has no skip of ours, so the step never stops early, with calls together
   * (four fresh debates) as one call at a time (two).
   */
  it("a writing seat that sits out keeps the step from stopping: the debate goes on, together every time, and one call at a time", async () => {
    quietWarn();
    const ours = /^JUDGE:(defender|critic):root[01]:r1:/u;
    const busyAt = /^JUDGE:(defender|critic):root2:r1:/u;
    const runs: string[] = [];
    for (const [label, row] of [["together-0", OWNER_CALL_CONCURRENCY], ["together-1", OWNER_CALL_CONCURRENCY],
      ["together-2", OWNER_CALL_CONCURRENCY], ["together-3", OWNER_CALL_CONCURRENCY], ["serial-0", undefined], ["serial-1", undefined]] as const) {
      const debate = await harness.admittedRun(`own-error-sat-out-${label}`, { panelRefs: [PANEL_REFS[0]!, PANEL_REFS[1]!, PANEL_REFS[3]!], depth: 2 });
      const scripted = scriptedAnswers(debate.question);
      const busy = new Set<string>();
      let refused = 0;
      const gates = await harness.startGates({}, undefined, (request: GateRequest, chat: string): GateOverride | null => {
        if (request.kind === "JUDGE" && busy.has(request.model)) {
          refused += 1;
          return { gateRefuses: "MODEL_NOT_ALLOWED" };
        }
        return scripted(request, chat);
      });
      const met: string[] = [];
      const composed = await harness.previewRunner(gates, "resend", {
        ...(row === undefined ? {} : { callConcurrency: row }), resilience: RUN_RESILIENCE,
        reword: (request: ProviderCallRequest): ProviderCallRequest => {
          if (busyAt.test(request.callSiteKey)) busy.add(PREVIEW_PROVIDER_REF_MODELS[request.providerRef] ?? "");
          return ownErrorAt((key) => ours.test(key), met)(request);
        }
      });
      runs.push(`${label}:${await ended(composed, debate)}:${String(met.length > 0)}:${String(refused > 0)}`);
    }
    expect(runs).toEqual(["together-0:COMPLETED:true:true", "together-1:COMPLETED:true:true", "together-2:COMPLETED:true:true",
      "together-3:COMPLETED:true:true", "serial-0:COMPLETED:true:true", "serial-1:COMPLETED:true:true"]);
  }, 900_000);

  it("only the support replies meet our error: a copy that went on and was lost goes on again when replayed", async () => {
    quietWarn();
    const runs: string[] = [];
    for (let repeat = 0; repeat < 3; repeat += 1) {
      const debate = await harness.admittedRun(`own-error-partial-replayed-${String(repeat)}`, { panelRefs: TWO_MAKERS, depth: 2 });
      const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
      const abort = new AbortController();
      // The first copy is lost at its first round-2 reply, once both skips were met and the attack replies answered.
      const rule = (lose: boolean, met: string[]) => (request: ProviderCallRequest): ProviderCallRequest => {
        if (lose && /:r2:/u.test(request.callSiteKey) && !abort.signal.aborted) abort.abort();
        return ownErrorAt((key) => SUPPORT_R1.test(key), met)(request);
      };
      const firstMet: string[] = [];
      const first = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY, reword: rule(true, firstMet) });
      const one = await first.runner.executeWorkItem(debate.workItemId, { executionLimitMs: 3_600_000, signal: abort.signal })
        .then((done) => String(done.kind), (error: unknown) => String((error as { code?: unknown }).code));
      await database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`,
        [debate.workItemId]);
      const secondMet: string[] = [];
      const second = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY, reword: rule(false, secondMet) });
      runs.push(`${one}:${await ended(second, debate)}:${String(secondMet.length)}`);
    }
    expect(runs).toEqual(["RUNNER_TIME_LIMIT_REACHED:COMPLETED:2", "RUNNER_TIME_LIMIT_REACHED:COMPLETED:2", "RUNNER_TIME_LIMIT_REACHED:COMPLETED:2"]);
  }, 900_000);

  it("a skipped reply beside a spend stop: the debate is served, as with a reply whose AI could not answer", async () => {
    const outcome = async (label: string, first: () => Error): Promise<string> => {
      const debate = await harness.admittedRun(label, { panelRefs: TWO_MAKERS, depth: 2 });
      const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
      const composed = await harness.previewRunner(gates, "resend", {
        reword: (request: ProviderCallRequest): ProviderCallRequest => {
          if (!REPLY_SITES.test(request.callSiteKey)) return request;
          if (request.callSiteKey === REPLY_SITE) throw first();
          // Every other reply meets the run's attempt ceiling: a spend stop, which ends the arguing.
          throw new TypedDomainError("RUN_COST_ENVELOPE_EXHAUSTED", "test-layer: the run's attempt ceiling");
        }
      });
      return ended(composed, debate);
    };
    quietWarn();
    const refused = await outcome("own-error-beside-stop-refused", () =>
      new JudgeContentRefusedError(new ProviderContentUnacceptedError(2, "SCHEMA_FAILED", "schema failed", "artifact:r", "ledger:r")));
    const skipped = await outcome("own-error-beside-stop-skipped", () => new TypedDomainError(OWN_CODE, "test-layer: a check of ours"));
    expect({ refused, skipped }).toEqual({ refused: "COMPLETED", skipped: "COMPLETED" });
  }, 600_000);

  it("a debate without paths: its second answer's error of ours still ends the debate with its own code, with no alarm", async () => {
    const debate = await harness.admittedRun("own-error-classic-root", { panelRefs: TWO_MAKERS, depth: 2 });
    const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
    const met: string[] = [];
    const warn = quietWarn();
    const composed = await harness.previewRunner(gates, "resend", { reword: ownErrorAt((key) => key === "JUDGE:root:secondary", met) });
    expect(await ended(composed, debate)).toBe(OWN_CODE);
    expect(met).toEqual(["JUDGE:root:secondary"]);
    expect(alarmsOf(warn)).toEqual([]);
  }, 600_000);

  it("a database failure in a reply's turn still ends the debate with its own code: no skip, no halt, no alarm", async () => {
    const debate = await harness.admittedRun("own-error-database", { panelRefs: TWO_MAKERS, depth: 2 });
    const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
    const met: string[] = [];
    const warn = quietWarn();
    const composed = await harness.previewRunner(gates, "resend", {
      reword: ownErrorAt((key) => key === REPLY_SITE, met, "DATABASE_POOL_FAILED")
    });
    expect(await ended(composed, debate)).toBe("DATABASE_POOL_FAILED");
    expect(met).toEqual([REPLY_SITE]);
    expect(composed.holdRecords.filter((record) => record.callSiteKey === REPLY_SITE)).toEqual([]);
    expect(alarmsOf(warn)).toEqual([]);
  }, 600_000);
});

describe("a resumed copy meets the same skip and buys nothing twice", () => {
  it("the first copy is lost after the skip; the next copy skips the same turn again, replays what was paid, and serves", async () => {
    const debate = await harness.admittedRun("own-error-resumed", { panelRefs: TWO_MAKERS, depth: 2 });
    const scripted = scriptedAnswers(debate.question);
    const firstMet: string[] = [];
    const abort = new AbortController();
    // The first copy is lost at the vendor's first answer after the skip (the keep-alive refuses its next call).
    const gates = await harness.startGates({}, undefined, (request: GateRequest, chat: string): GateOverride | null => {
      if (request.kind !== "PROBE" && firstMet.length > 0 && !abort.signal.aborted) abort.abort();
      return scripted(request, chat);
    });
    const warn = quietWarn();
    const first = await harness.previewRunner(gates, "resend", { reword: ownErrorAt((key) => key === REPLY_SITE, firstMet) });
    await expect(first.runner.executeWorkItem(debate.workItemId, { executionLimitMs: 3_600_000, signal: abort.signal }))
      .rejects.toMatchObject({ code: "RUNNER_TIME_LIMIT_REACHED" });
    expect(firstMet).toEqual([REPLY_SITE]);
    expect(first.holdRecords.filter((record) => record.callSiteKey === REPLY_SITE).map((record) => record.state)).toEqual(["EXPANSION_HALTED"]);
    const lostAt = Number((await rows<{ s: string }>(
      `SELECT coalesce(max(sequence), 0)::text AS s FROM ledger.ledger_entry WHERE run_id=$1`, [debate.runId]))[0]!.s);
    const paidBefore = await rows<{ key: string; actor: string }>(`SELECT call_site_key AS key, actor_ref AS actor FROM ledger.ledger_entry
      WHERE run_id=$1 AND action_kind='MODEL_CALL' AND outcome='OK'`, [debate.runId]);
    expect(paidBefore.length).toBeGreaterThan(0);
    // The claim lapses (a lost copy renews it no more); the next copy claims the work item again and finishes it.
    await database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`,
      [debate.workItemId]);
    const secondMet: string[] = [];
    const second = await harness.previewRunner(gates, "resend", { reword: ownErrorAt((key) => key === REPLY_SITE, secondMet) });
    const result = await harness.completedRun(second, debate, gates);
    // The same turn met the same error again and was skipped again, the same way, with its own alarm.
    expect(secondMet).toEqual([REPLY_SITE]);
    expect(second.holdRecords.filter((record) => record.callSiteKey === REPLY_SITE).map((record) => record.state)).toEqual(["EXPANSION_HALTED"]);
    expect(alarmsOf(warn).map((line) => [line.callSiteKey, line.code])).toEqual([[REPLY_SITE, OWN_CODE], [REPLY_SITE, OWN_CODE]]);
    // Nothing the first copy was answered was bought again, and the skipped turn was never bought at all.
    const paidAfter = await rows<{ key: string; actor: string }>(`SELECT call_site_key AS key, actor_ref AS actor FROM ledger.ledger_entry
      WHERE run_id=$1 AND action_kind='MODEL_CALL' AND outcome='OK' AND sequence > $2`, [debate.runId, lostAt]);
    const before = new Set(paidBefore.map((row) => `${row.key} ${row.actor}`));
    expect(paidAfter.filter((row) => before.has(`${row.key} ${row.actor}`))).toEqual([]);
    expect(await callsAt(debate.runId, (key) => key === REPLY_SITE)).toEqual([]);
    const { answer } = await harness.servedAnswer(debate, result.answerId);
    expect(answer!.condition_mark_records.filter((record) => record.mark === "UNAUTHORED-BRANCH-HALTED")
      .map((record) => [record.call_site_key, record.reason])).toEqual([[REPLY_SITE, OWN_ERROR_HALT_REASON]]);
  }, 900_000);
});

describe("a path debate: a later path's first answer is skipped and its path drops; the first path's still ends the debate", () => {
  it("path b2's root meets our error: b2 drops as a path whose AI could not be reached drops, b1 and b3 are argued and served", async () => {
    const met: string[] = [];
    const warn = quietWarn();
    const run = await runPathsDebate(harness, database.pool, { label: "own-error-path-root", owner: owner!,
      reword: ownErrorAt((key) => seatBaseCallSiteKey(key) === "JUDGE:root:secondary", met) });
    expect(met.map(seatBaseCallSiteKey)).toEqual(["JUDGE:root:secondary"]);
    expect(run.holdRecords.filter((record) => record.callSiteKey === "JUDGE:root:secondary")).toEqual([
      expect.objectContaining({ state: "MAKER_POSITION_HALTED", transportOutcome: "FAILED" })
    ]);
    const roots = await rows<{ path_id: string }>(`SELECT path_id FROM core.path_root WHERE run_id=$1 ORDER BY root_index`, [run.debate.runId]);
    expect(roots.map((row) => row.path_id)).toEqual(["b1", "b3"]);
    expect(run.calls.filter((call) => seatBaseCallSiteKey(call.call_site_key) === "JUDGE:root:secondary")).toEqual([]);
    expect(alarmsOf(warn)).toEqual([expect.objectContaining({ code: OWN_CODE, step: "MAKER_POSITION", callSiteKey: "JUDGE:root:secondary",
      role: "POSITION" })]);
  }, 600_000);

  it("path b1's root (root 0, which the debate cannot do without) meets our error: the debate ends on it, as today, with no alarm", async () => {
    const met: string[] = [];
    const warn = quietWarn();
    const refused = await refusedPathsRun(harness, database.pool, { label: "own-error-path-first", owner: owner!,
      reword: ownErrorAt((key) => seatBaseCallSiteKey(key) === "JUDGE", met) });
    expect(refused.code).toBe(OWN_CODE);
    expect(met.map(seatBaseCallSiteKey)).toEqual(["JUDGE"]);
    expect(alarmsOf(warn)).toEqual([]);
  }, 600_000);

  it("every reply meets our error: the debate stops once the writing seats or the first round were skipped, on the first error", async () => {
    const met: string[] = [];
    const seen: string[] = [];
    const warn = quietWarn();
    const refused = await refusedPathsRun(harness, database.pool, { label: "own-error-path-every-reply", owner: owner!,
      reword: seeing(seen, ownErrorAt((key) => REPLY_SITES.test(key), met)) });
    expect(refused.code).toBe(OWN_CODE);
    expect(alarmsOf(warn)).toHaveLength(met.length);
    const after = paidAfterFirst(seen, (key) => REPLY_SITES.test(key));
    console.log(`COUNT path-every-reply: skips=${String(met.length)} paidAfterFirstSkip=${String(after.length)} total=${String(seen.filter((key) => !REPLY_SITES.test(key)).length)} ledger=${String(refused.calls.length)} ${JSON.stringify(after)}`);
    expect(seen.filter((key) => !REPLY_SITES.test(key)).length).toBeLessThanOrEqual(PATH_EVERY_REPLY_TOTAL_AT_MOST);
    expect(after.filter((key) => !key.startsWith("PANEL:JUDGE:root:") && !key.startsWith("JUDGE:review:"))).toEqual([]);
  }, 600_000);
});

describe("a path debate whose arguing failed is argued again with every path, once the fault is gone", () => {
  const pathStates = async (runId: string) => (await rows<{ path_id: string; state: string }>(
    `SELECT path_id, state FROM core.path_outcome WHERE run_id=$1 ORDER BY path_id`, [runId])).map((row) => `${row.path_id}=${row.state}`);
  /**
   * A copy whose arguing fails stores no path's answer so far: a path whose root's save was stopped by the failure would read as
   * having no root and be stored FAILED, and the next copy reads a stored answer back instead of writing it. The next copy, with
   * the fault gone, works every path again from the record, so every path is answered, and a call answered OK before is replayed,
   * never bought again. Our own error met by every reply (the step's stop), and a failure that ends a debate the old way.
   */
  it.each([[OWN_CODE], ["DATABASE_POOL_FAILED"]])("first copy ends on %s; the next copy answers every path and buys nothing twice", async (code) => {
    quietWarn();
    const options = { label: `own-error-path-again-${code.toLowerCase()}`, owner: owner! };
    const { debate } = await admittedPathsRun(harness, database.pool, options);
    const broken = await composedPathsRunner(harness, debate, { ...options, reword: ownErrorAt((key) => REPLY_SITES.test(key), [], code) });
    expect(await ended(broken.composed, debate)).toBe(code);
    expect((await pathStates(debate.runId)).filter((state) => state.endsWith("=FAILED"))).toEqual([]);
    const lostAt = Number((await rows<{ s: string }>(
      `SELECT coalesce(max(sequence), 0)::text AS s FROM ledger.ledger_entry WHERE run_id=$1`, [debate.runId]))[0]!.s);
    const paidBefore = await rows<{ key: string; actor: string }>(`SELECT call_site_key AS key, actor_ref AS actor FROM ledger.ledger_entry
      WHERE run_id=$1 AND action_kind='MODEL_CALL' AND outcome='OK'`, [debate.runId]);
    await database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`,
      [debate.workItemId]);
    const fixed = await composedPathsRunner(harness, debate, options);
    expect(await ended(fixed.composed, debate)).toBe("COMPLETED");
    expect(await pathStates(debate.runId)).toEqual(["b1=READY", "b2=READY", "b3=READY"]);
    const paidAfter = await rows<{ key: string; actor: string }>(`SELECT call_site_key AS key, actor_ref AS actor FROM ledger.ledger_entry
      WHERE run_id=$1 AND action_kind='MODEL_CALL' AND outcome='OK' AND sequence > $2`, [debate.runId, lostAt]);
    const before = new Set(paidBefore.map((row) => `${row.key} ${row.actor}`));
    expect(paidBefore.length).toBeGreaterThan(0);
    expect(paidAfter.filter((row) => before.has(`${row.key} ${row.actor}`))).toEqual([]);
  }, 900_000);
});

describe("an error of ours after the vendor answered and the reply was billed", () => {
  it("the turn is skipped and its charge is the site's; a resumed copy buys that one failed attempt again (the site's too), and nothing else", async () => {
    const debate = await harness.admittedRun("own-error-after-billed", { panelRefs: TWO_MAKERS, depth: 2 });
    const scripted = scriptedAnswers(debate.question);
    // One call at a time: the request `reword` sees is the next one the gate answers. The reply to root 0's support reply reports a
    // usage counter our gateway refuses (PROVIDER_USAGE_INVALID) after the vendor billed it.
    let nextIsTarget = false;
    let targetsAnswered = 0;
    const abort = new AbortController();
    const gates = await harness.startGates({}, undefined, (request: GateRequest, chat: string): GateOverride | null => scripted(request, chat),
      undefined, (request) => {
        if (request.kind === "PROBE" || !nextIsTarget) return null;
        targetsAnswered += 1;
        return { input: -1, output: 50 };
      });
    const watch = (lose: boolean) => (request: ProviderCallRequest): ProviderCallRequest => {
      // The first copy is lost at its first call after the billed one (the keep-alive refuses the call after that).
      if (lose && targetsAnswered > 0 && !abort.signal.aborted) abort.abort();
      nextIsTarget = seatBaseCallSiteKey(request.callSiteKey) === REPLY_SITE;
      return request;
    };
    const warn = quietWarn();
    const first = await harness.previewRunner(gates, "resend", { reword: watch(true) });
    await expect(first.runner.executeWorkItem(debate.workItemId, { executionLimitMs: 3_600_000, signal: abort.signal }))
      .rejects.toMatchObject({ code: "RUNNER_TIME_LIMIT_REACHED" });
    expect(targetsAnswered).toBe(1);
    expect(first.holdRecords.filter((record) => record.callSiteKey === REPLY_SITE)).toEqual([
      expect.objectContaining({ state: "EXPANSION_HALTED", transportOutcome: "FAILED", attemptsSpent: 1 })
    ]);
    // The billed attempt stays on the ledger, FAILED: the money was spent. The site carries it (0165's call waiver; the person's month
    // leaving it out is shown in unsaved-answer-run.test.ts, whose debates are charged).
    expect((await callsAt(debate.runId, (key) => key === REPLY_SITE)).map((call) => call.outcome)).toEqual(["FAILED"]);
    const lostAt = Number((await rows<{ s: string }>(
      `SELECT coalesce(max(sequence), 0)::text AS s FROM ledger.ledger_entry WHERE run_id=$1`, [debate.runId]))[0]!.s);
    const paidBefore = await rows<{ key: string; actor: string }>(`SELECT call_site_key AS key, actor_ref AS actor FROM ledger.ledger_entry
      WHERE run_id=$1 AND action_kind='MODEL_CALL' AND outcome='OK'`, [debate.runId]);
    await database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`,
      [debate.workItemId]);
    const second = await harness.previewRunner(gates, "resend", { reword: watch(false) });
    await harness.completedRun(second, debate, gates);
    // The resumed copy cannot reuse an attempt the gateway recorded FAILED: it buys that one attempt again, meets the same error and
    // skips the turn again. Every call answered OK before is read from the record.
    expect(targetsAnswered).toBe(2);
    expect((await callsAt(debate.runId, (key) => key === REPLY_SITE)).map((call) => call.outcome)).toEqual(["FAILED", "FAILED"]);
    expect(second.holdRecords.filter((record) => record.callSiteKey === REPLY_SITE).map((record) => record.state)).toEqual(["EXPANSION_HALTED"]);
    expect(alarmsOf(warn).map((line) => [line.callSiteKey, line.code])).toEqual([[REPLY_SITE, "PROVIDER_USAGE_INVALID"], [REPLY_SITE, "PROVIDER_USAGE_INVALID"]]);
    const paidAfter = await rows<{ key: string; actor: string }>(`SELECT call_site_key AS key, actor_ref AS actor FROM ledger.ledger_entry
      WHERE run_id=$1 AND action_kind='MODEL_CALL' AND outcome='OK' AND sequence > $2`, [debate.runId, lostAt]);
    const before = new Set(paidBefore.map((row) => `${row.key} ${row.actor}`));
    expect(paidAfter.filter((row) => before.has(`${row.key} ${row.actor}`))).toEqual([]);
  }, 900_000);
});
