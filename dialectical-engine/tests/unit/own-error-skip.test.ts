import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { TEAM_ALARM_KIND, TypedDomainError } from "@debateai/kernel";
import { MonthWallReachedError } from "@debateai/budget";
import { JudgeContentRefusedError, NodeReviewContentRefusedError } from "@debateai/judgement";
import { ProviderCallFailedError, ProviderContentUnacceptedError } from "@debateai/providers";
import {
  OWN_ERROR_LEDGER_ENTRY_REF,
  haltedExpansionConditionRecord,
  reviewFailureOutcome,
  unreviewedPointWords,
  withCooldownRetry,
  type HaltedExpansionRecord,
  type HoldProgressEvent
} from "@debateai/runner";
import { assertRequiredConditionMarkRecords } from "@debateai/serve";
import {
  ONE_AI_SKIPPED_OWN_ERROR,
  alarmOwnErrorSkip,
  createOwnErrorSkipBook,
  ownErrorSkipsOneAi,
  saveFailureSkipsOneTurn,
  SAVE_STOPS
} from "../../apps/runner/src/own-error-skip.js";
import { OWN_ERROR_HALT_REASON } from "../../apps/runner/src/story-snapshot.js";
import { monthPausedStop } from "../../apps/runner/src/month-pause.js";
import { CALL_LANE_HELD_BACK, CALL_LANE_STOPPED } from "../../apps/runner/src/call-scheduler.js";
import { RUN_HANDOVER_IMPOSSIBLE } from "../../apps/runner/src/run-replay.js";

/**
 * The owner's choice: an error of our own in one AI's turn of a main step (the first answers, the replies, the reviewer) is
 * treated like an AI that could not answer. That AI is skipped for that step, the debate goes on, and the team is alarmed.
 * Where every AI of the step is skipped, the debate still stops as it did.
 */

const typed = (code: string) => new TypedDomainError(code, `test-layer ${code} with a person's words that must never be logged`);
/** A database driver's own failure: an Error with a five-character state, never one of our typed errors. */
const databaseFailure = () => Object.assign(new Error("connection terminated unexpectedly"), { code: "08006" });
const refusal = () => new ProviderContentUnacceptedError(2, "SCHEMA_FAILED", "schema failed", "artifact:r", "ledger:r");

describe("which errors of ours skip one AI's turn (ownErrorSkipsOneAi, the one place it is decided)", () => {
  it("a check of ours that fails while one turn is prepared, sent or read, a code on the list or not", () => {
    for (const code of [
      "PROMPT_FRAME_MATERIAL_MALFORMED", "PROVIDER_PAGE_TEXT_UNPLACED", "PROVIDER_THINKING_LEVEL_UNSUPPORTED",
      "JUDGE_SOURCES_LEG_INVALID", "PROMPT_PATCH_NOT_APPLICABLE", "A_CHECK_NOBODY_HAS_WRITTEN_YET"
    ]) expect(ownErrorSkipsOneAi(typed(code)), code).toBe(true);
  });

  it("never the month wall, its pause, a money or quota stop, or money bookkeeping", () => {
    for (const error of [
      new MonthWallReachedError(new Date("2026-12-31T00:00:00.000Z")), monthPausedStop(),
      typed("RUN_COST_ENVELOPE_MONEY_REACHED"), typed("RUN_COST_ENVELOPE_EXHAUSTED"), typed("DAILY_COST_ENVELOPE_REACHED"),
      typed("PERSON_ALLOWANCE_REACHED"), typed("PROVIDER_USAGE_UNREPORTED"), typed("CALL_BUDGET_EXHAUSTED"),
      typed("INTERNAL_FUNDING_UNAVAILABLE"), typed("INTERNAL_ALLOWANCE_UNAVAILABLE"), typed("RUN_CEILING_BELOW_FIRST_CALL"),
      typed("STORY_COST_ENVELOPE_REACHED"), typed("MODEL_SPEND_TOTAL_UNREPRESENTABLE"), typed("COST_ENVELOPE_SPEND_INVALID")
    ]) expect(ownErrorSkipsOneAi(error), (error as TypedDomainError).code).toBe(false);
  });

  it("never a stop or a set-aside, a lease, the database or the release fence", () => {
    for (const error of [
      typed("RUNNER_CLAIM_LOST"), typed("RUNNER_TIME_LIMIT_REACHED"), typed("RUNNER_RETIRING"), typed(CALL_LANE_STOPPED),
      typed(CALL_LANE_HELD_BACK), typed(RUN_HANDOVER_IMPOSSIBLE), typed("PRIVATE_CONTENT_ERASED"), typed("START_MENU_INVALID"),
      typed("DATABASE_POOL_FAILED"), typed("CONTENT_LEASE_TURN_UNAVAILABLE"), typed("CONTENT_CIPHER_UNAVAILABLE"),
      typed("RUN_SETTINGS_VERSION_DRIFT"), typed("RELEASE_NOT_SERVED"), typed("MADE_BY_NEWER_RELEASE"),
      databaseFailure(), new TypeError("ENGINE_MATERIAL_INVALID"), new Error("anything untyped")
    ]) expect(ownErrorSkipsOneAi(error), String((error as { code?: unknown }).code ?? error)).toBe(false);
  });

  it("never a setting that is the same for every AI, nor a vendor's failure or a reply that could not be used", () => {
    for (const error of [
      typed("ENGINE_CONTRACT_HASH_UNSEALED"), typed("DEBATE_SHAPE_RUNNER_UNCONFIGURED"), typed("ADAPTIVE_STOPPING_CONTROLS_UNRESOLVED"),
      typed("STRUCTURAL_CEILING_DEPTH_INVALID"), typed("DEBATE_MAKER_UNRESOLVED"),
      new ProviderCallFailedError(new Error("down"), 3, "TIMED_OUT", "ledger:dead"), refusal(),
      new JudgeContentRefusedError(refusal()), new NodeReviewContentRefusedError(refusal()),
      typed("JUDGE_SCHEMA_FAILURE"), typed("JUDGE_PARSE_FAILURE"), typed("NODE_REVIEW_PARSE_FAILURE"),
      typed("PROVIDER_STRUCTURE_UNREPAIRED"), typed("PRODUCER_GRADING_FORBIDDEN")
    ]) expect(ownErrorSkipsOneAi(error), (error as TypedDomainError).code).toBe(false);
  });

  it("never an error that carries a stop or a database failure as its cause, up to three levels down", () => {
    const wrapped = (cause: unknown) => Object.assign(typed("A_WRAPPER_OF_OURS"), { cause });
    expect(ownErrorSkipsOneAi(wrapped(typed("RUN_COST_ENVELOPE_MONEY_REACHED")))).toBe(false);
    expect(ownErrorSkipsOneAi(wrapped(wrapped(wrapped(monthPausedStop()))))).toBe(false);
    expect(ownErrorSkipsOneAi(wrapped(databaseFailure()))).toBe(false);
    expect(ownErrorSkipsOneAi(wrapped(typed("PROMPT_FRAME_MATERIAL_MALFORMED")))).toBe(true);
  });
});

const policy = Object.freeze({ cooldownMs: 600_000, finalRetryAttempts: 1, maxCooldownHoldsPerRun: 2 });

function recorder() {
  const events: HoldProgressEvent[] = [];
  return {
    events,
    countCooldownHolds: vi.fn(async () => 0),
    record: vi.fn(async (event: HoldProgressEvent) => { events.push(event); }),
    wait: vi.fn(async () => undefined)
  };
}

const replySite = {
  runId: "run:own-error", callSiteKey: "JUDGE:defender:root0:r1:p0", parentNodeId: "node:root-0", plannedLegCount: 1,
  baseMaxAttempts: 3, failureScope: "EXPANSION" as const, policy
};

/** The runner's own switch: the rule, then (as the runner does) an alarm and a note; here, only a count. */
const runnerRule = () => {
  const told: unknown[] = [];
  return { told, skipsOnOwnError: vi.fn((error: unknown) => { told.push(error); return ownErrorSkipsOneAi(error); }) };
};

describe("one AI's turn that meets an error of ours is skipped as an AI that could not answer (withCooldownRetry)", () => {
  it("a reply: halted at once, FAILED, OWN_ERROR, its one could-not-do record, no hold, no wait, never asked again", async () => {
    const hold = recorder();
    const rule = runnerRule();
    const error = typed("PROMPT_FRAME_MATERIAL_MALFORMED");
    const attempt = vi.fn(async () => { throw error; });
    const outcome = await withCooldownRetry({ ...replySite, hold, attempt, haltsOnContentRefusal: true, skipsOnOwnError: rule.skipsOnOwnError });
    expect(outcome).toEqual({ kind: "HALTED", record: {
      callSiteKey: "JUDGE:defender:root0:r1:p0", parentNodeId: "node:root-0", plannedLegCount: 1,
      terminalTransportOutcome: "FAILED", lastLedgerEntryRef: OWN_ERROR_LEDGER_ENTRY_REF, haltedBy: "OWN_ERROR"
    } });
    expect(attempt.mock.calls).toEqual([[3]]);
    expect(rule.told).toEqual([error]);
    expect(hold.countCooldownHolds).not.toHaveBeenCalled();
    expect(hold.wait).not.toHaveBeenCalled();
    expect(hold.events).toEqual([{
      kind: "ledger.could_not_do", state: "EXPANSION_HALTED", runId: "run:own-error", callSiteKey: "JUDGE:defender:root0:r1:p0",
      parentNodeId: "node:root-0", holdMs: 600_000, holdUntil: null, attemptsSpent: 0, transportOutcome: "FAILED", plannedLegCount: 1
    }]);
  });

  it("a review and a path's later root: the same halt, under their own step's record", async () => {
    for (const [failureScope, state] of [["REVIEW", "REVIEW_HALTED"], ["MAKER_POSITION", "MAKER_POSITION_HALTED"]] as const) {
      const hold = recorder();
      const outcome = await withCooldownRetry({ ...replySite, failureScope, hold, skipsOnOwnError: ownErrorSkipsOneAi,
        attempt: async () => { throw typed("JUDGE_REVIEW_MATERIAL_UNDECLARED"); } });
      expect(outcome).toMatchObject({ kind: "HALTED", record: { haltedBy: "OWN_ERROR", terminalTransportOutcome: "FAILED" } });
      expect(hold.events.map((event) => event.state)).toEqual([state]);
    }
  });

  it("a legacy site's halt names the attempts the ledger holds for it (a billed attempt before the error included)", async () => {
    const hold = recorder();
    const attempt = vi.fn()
      .mockRejectedValueOnce(typed("PROVIDER_USAGE_INVALID"))
      .mockRejectedValueOnce(new ProviderCallFailedError(new Error("down"), 3, "TIMED_OUT", "ledger:dead"));
    await withCooldownRetry({ ...replySite, hold, skipsOnOwnError: ownErrorSkipsOneAi, ownErrorAttemptsSpent: async () => 1, attempt });
    expect(hold.events.map((event) => [event.state, event.attemptsSpent])).toEqual([["EXPANSION_HALTED", 1]]);
    const retried = recorder();
    await withCooldownRetry({ ...replySite, hold: retried, skipsOnOwnError: ownErrorSkipsOneAi, ownErrorAttemptsSpent: async () => 4,
      attempt: vi.fn()
        .mockRejectedValueOnce(new ProviderCallFailedError(new Error("down"), 3, "TIMED_OUT", "ledger:dead"))
        .mockRejectedValueOnce(typed("PROVIDER_USAGE_INVALID")) });
    expect(retried.events.at(-1)).toMatchObject({ state: "EXPANSION_HALTED", attemptsSpent: 4 });
  });

  it("counts an assigned site's true attempts off the ledger, as every halt does", async () => {
    const hold = recorder();
    await withCooldownRetry({ ...replySite, hold, skipsOnOwnError: ownErrorSkipsOneAi, siteAttemptsSpent: async () => 1,
      attempt: async () => { throw typed("PROMPT_FRAME_MATERIAL_MALFORMED"); } });
    expect(hold.events.map((event) => event.attemptsSpent)).toEqual([1]);
  });

  it("the month wall and a database failure still end or pause the debate exactly as before: nothing recorded, the same error", async () => {
    for (const error of [new MonthWallReachedError(new Date("2026-12-31T00:00:00.000Z")), monthPausedStop(), databaseFailure(),
      typed("DATABASE_POOL_FAILED")]) {
      const hold = recorder();
      await expect(withCooldownRetry({ ...replySite, hold, haltsOnContentRefusal: true, skipsOnOwnError: ownErrorSkipsOneAi,
        attempt: async () => { throw error; } })).rejects.toBe(error);
      expect(hold.events).toEqual([]);
      expect(hold.wait).not.toHaveBeenCalled();
    }
  });

  it("without the switch (root 0, a root the debate cannot do without) an error of ours travels unchanged, as today", async () => {
    const hold = recorder();
    const error = typed("PROMPT_FRAME_MATERIAL_MALFORMED");
    await expect(withCooldownRetry({ ...replySite, failureScope: "MAKER_POSITION", hold,
      attempt: async () => { throw error; } })).rejects.toBe(error);
    expect(hold.events).toEqual([]);
  });

  it("a vendor's failure is never handed to the rule: it keeps its hold, its final retry and its own halt", async () => {
    const hold = recorder();
    const rule = runnerRule();
    const dead = () => new ProviderCallFailedError(new Error("down"), 3, "TIMED_OUT", "ledger:dead");
    const outcome = await withCooldownRetry({ ...replySite, hold, skipsOnOwnError: rule.skipsOnOwnError,
      attempt: async () => { throw dead(); } });
    expect(rule.told).toEqual([]);
    expect(outcome).toEqual({ kind: "HALTED", record: {
      callSiteKey: "JUDGE:defender:root0:r1:p0", parentNodeId: "node:root-0", plannedLegCount: 1,
      terminalTransportOutcome: "TIMED_OUT", lastLedgerEntryRef: "ledger:dead"
    } });
    expect(hold.events.map((event) => event.state)).toEqual(["COOLDOWN_HOLD", "COOLDOWN_RETRY", "EXPANSION_HALTED"]);
  });

  it("an error of ours on the final retry after a vendor's hold: the turn is skipped, naming the first sequence's attempts", async () => {
    const hold = recorder();
    const attempt = vi.fn()
      .mockRejectedValueOnce(new ProviderCallFailedError(new Error("down"), 3, "TIMED_OUT", "ledger:dead"))
      .mockRejectedValueOnce(typed("PROMPT_FRAME_MATERIAL_MALFORMED"));
    const outcome = await withCooldownRetry({ ...replySite, hold, skipsOnOwnError: ownErrorSkipsOneAi, attempt });
    expect(outcome).toMatchObject({ kind: "HALTED", record: { haltedBy: "OWN_ERROR", lastLedgerEntryRef: OWN_ERROR_LEDGER_ENTRY_REF } });
    expect(hold.events.map((event) => [event.state, event.attemptsSpent])).toEqual([
      ["COOLDOWN_HOLD", 3], ["COOLDOWN_RETRY", 3], ["EXPANSION_HALTED", 3]
    ]);
  });

  it("a refused reply keeps its own halt (R22), never the own-error one", async () => {
    const hold = recorder();
    const rule = runnerRule();
    const outcome = await withCooldownRetry({ ...replySite, hold, haltsOnContentRefusal: true, skipsOnOwnError: rule.skipsOnOwnError,
      attempt: async () => { throw new JudgeContentRefusedError(refusal()); } });
    expect(rule.told).toEqual([]);
    expect(outcome).toMatchObject({ kind: "HALTED", record: { haltedBy: "CONTENT_REFUSED", lastLedgerEntryRef: "ledger:r" } });
  });
});

describe("the team's alarm: one line per skip, codes and places only", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const linesOf = (calls: readonly (readonly unknown[])[]) => calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
  const facts = { runId: "run:own-error", step: "EXPANSION", callSiteKey: "JUDGE:defender:root0:r1:p0",
    providerRef: "preview:qwen-3-8-flash", role: "SUPPORT_ATTACK", seatIndex: 2 } as const;

  it("names the code on the runtime list, the step, the call site, the AI and its seat, the run and the place in our program", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    alarmOwnErrorSkip(typed("PROMPT_FRAME_MATERIAL_MALFORMED"), facts);
    const lines = linesOf(warn.mock.calls);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: TEAM_ALARM_KIND, alarm: ONE_AI_SKIPPED_OWN_ERROR, code: "PROMPT_FRAME_MATERIAL_MALFORMED",
      step: "EXPANSION", runId: "run:own-error", callSiteKey: "JUDGE:defender:root0:r1:p0", providerRef: "preview:qwen-3-8-flash",
      role: "SUPPORT_ATTACK", seatIndex: 2 });
    expect(JSON.stringify(lines)).not.toContain("person's words");
  });

  it("the place is the first file and line in our program the error came from, without the function's name", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    alarmOwnErrorSkip(monthPausedStop(), facts);
    expect(linesOf(warn.mock.calls)[0]).toMatchObject({ code: "RUN_MONTH_PAUSED", place: expect.stringMatching(/^apps\/runner\/src\/month-pause\.ts:\d+$/u) });
  });

  it("a code that is not on the runtime list is named by the runner's catch-all, never by itself", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    alarmOwnErrorSkip(typed("A_CHECK_NOBODY_HAS_WRITTEN_YET"), { ...facts, providerRef: null, role: null, seatIndex: null });
    const lines = linesOf(warn.mock.calls);
    expect(lines[0]).toMatchObject({ code: "UNRECOGNIZED_DOMAIN_ERROR", providerRef: null, role: null, seatIndex: null });
    expect(JSON.stringify(lines)).not.toContain("NOBODY");
  });
});

describe("when every AI of a step is skipped, the debate stops as it always did (createOwnErrorSkipBook)", () => {
  const A = "SUPPORT_ATTACK#0";
  const B = "SUPPORT_ATTACK#1";
  const cover = (firstRoundTurns = 0) => ({ seats: [A, B], firstRoundTurns });

  it("early: once every seat of the step had a turn skipped and nothing else ended, it stops on the step's first error by rank", () => {
    const book = createOwnErrorSkipBook();
    const later = typed("PROMPT_FRAME_MATERIAL_MALFORMED");
    const first = typed("PROMPT_FRAME_MATERIAL_MALFORMED");
    book.note("EXPANSION", [1, 0, 5], later, A);
    expect(book.stopEarly("EXPANSION", cover())).toBeNull();
    book.note("EXPANSION", [0, 0, 4], first, B);
    expect(book.skipped("EXPANSION")).toBe(2);
    expect(book.stopEarly("EXPANSION", cover())).toEqual({ error: first });
    expect(book.isStop(first)).toBe(true);
    expect(book.isStop(later)).toBe(false);
    // The review's own catch lets a step's stop travel as it is, never as one unavailable review.
    expect(reviewFailureOutcome(first)).toEqual({ kind: "RETHROW" });
    expect(reviewFailureOutcome(later)).toEqual({ kind: "UNAVAILABLE" });
  });

  it("early: a step whose every first-round turn was skipped stops, even when not every seat was asked in it", () => {
    const book = createOwnErrorSkipBook();
    const first = typed("PROMPT_FRAME_MATERIAL_MALFORMED");
    book.note("EXPANSION", [], first, A, true);
    book.note("EXPANSION", [], typed("PROMPT_FRAME_MATERIAL_MALFORMED"), A, true);
    // A later turn's skip does not stand in for a first-round turn never asked (one under a first answer that dropped).
    book.note("EXPANSION", [], typed("PROMPT_FRAME_MATERIAL_MALFORMED"), A, false);
    expect(book.stopEarly("EXPANSION", cover(3))).toBeNull();
    book.note("EXPANSION", [], typed("PROMPT_FRAME_MATERIAL_MALFORMED"), A, true);
    expect(book.stopEarly("EXPANSION", cover(3))?.error).toBe(first);
  });

  it("early: never while a seat of the step has no skip of ours, a seat that sat out included", () => {
    const book = createOwnErrorSkipBook();
    // Three writing seats; the third sat out (it could not answer): it has no skip, so the step is not covered.
    book.note("EXPANSION", [], typed("PROMPT_FRAME_MATERIAL_MALFORMED"), A);
    book.note("EXPANSION", [], typed("PROMPT_FRAME_MATERIAL_MALFORMED"), B);
    expect(book.stopEarly("EXPANSION", { seats: [A, B, "SUPPORT_ATTACK#2"], firstRoundTurns: 6 })).toBeNull();
  });

  it("early: never when the skips are of different codes (different faults); the late rule still ends the step then", () => {
    const book = createOwnErrorSkipBook();
    const first = typed("PROMPT_FRAME_MATERIAL_MALFORMED");
    book.note("EXPANSION", [], first, A);
    book.note("EXPANSION", [], typed("JUDGE_SOURCES_LEG_INVALID"), B);
    expect(book.stopEarly("EXPANSION", cover(2))).toBeNull();
    expect(book.stopWhenEveryTurnSkipped()?.error).toBe(first);
  });

  it("never when one turn of the step answered, or ended another way (a vendor's halt, a hidden review, a spend stop's turn)", () => {
    for (const end of ["ANSWERED", "OTHER"] as const) {
      const book = createOwnErrorSkipBook();
      book.note("REVIEW", [], typed("PROMPT_FRAME_MATERIAL_MALFORMED"), A);
      book.ended("REVIEW", end);
      book.note("REVIEW", [], typed("PROMPT_FRAME_MATERIAL_MALFORMED"), B);
      expect(book.stopEarly("REVIEW", cover(1)), end).toBeNull();
      expect(book.stopWhenEveryTurnSkipped(), end).toBeNull();
    }
  });

  it("the reviewer's case: one reply skipped, the next ended by the run's attempt ceiling: the debate is not stopped for our error", () => {
    const book = createOwnErrorSkipBook();
    book.note("EXPANSION", [], typed("PROMPT_FRAME_MATERIAL_MALFORMED"), A);
    // The next reply's call met the spend stop: it ended, not as a skip of ours.
    book.ended("EXPANSION", "OTHER");
    expect(book.stopEarly("EXPANSION", cover(4))).toBeNull();
    expect(book.stopWhenEveryTurnSkipped()).toBeNull();
  });

  it("late: once the arguing is over, a step whose every ended turn was skipped ends on its first error; another step's answers do not count", () => {
    const book = createOwnErrorSkipBook();
    const first = typed("PROMPT_FRAME_MATERIAL_MALFORMED");
    book.ended("MAKER_POSITION", "ANSWERED");
    book.ended("EXPANSION", "ANSWERED");
    book.note("MAKER_POSITION", [0, 0, 2], typed("PROMPT_FRAME_MATERIAL_MALFORMED"), "POSITION#2");
    book.note("REVIEW", [], first, A);
    book.note("REVIEW", [], typed("JUDGE_REVIEW_MATERIAL_UNDECLARED"), A);
    expect(book.stopEarly("REVIEW", cover())).toBeNull();
    expect(book.stopWhenEveryTurnSkipped()?.error).toBe(first);
    expect(createOwnErrorSkipBook().stopWhenEveryTurnSkipped()).toBeNull();
  });

  it("a resumed copy that meets the same turns in the same order decides the same way, at the same turn", () => {
    const decide = () => {
      const book = createOwnErrorSkipBook();
      const errors = [typed("PROMPT_FRAME_MATERIAL_MALFORMED"), typed("PROMPT_FRAME_MATERIAL_MALFORMED")];
      const after = [
        (book.note("REVIEW", [0, 1, 0], errors[0], B), book.stopEarly("REVIEW", cover())),
        (book.note("REVIEW", [1, 1, 3], errors[1], A), book.stopEarly("REVIEW", cover()))
      ];
      return { after, errors };
    };
    const [one, two] = [decide(), decide()];
    expect(one.after.map((stop) => stop?.error ?? null)).toEqual([null, one.errors[0]]);
    expect(two.after.map((stop) => stop?.error ?? null)).toEqual([null, two.errors[0]]);
  });
});

describe("what a skipped turn leaves on the answer: the step's own records for an AI that could not answer", () => {
  const ownError: HaltedExpansionRecord = Object.freeze({
    callSiteKey: "JUDGE:defender:root0:r1:p0", parentNodeId: "node:root-0", plannedLegCount: 1,
    terminalTransportOutcome: "FAILED", lastLedgerEntryRef: OWN_ERROR_LEDGER_ENTRY_REF, haltedBy: "OWN_ERROR"
  });

  it("a halted reply: the same mark and lift path, a coded reason that never says 'transport' and that the story is never handed", () => {
    const record = haltedExpansionConditionRecord(ownError);
    const { haltedBy: _haltedBy, ...asTransport } = ownError;
    expect(record).toEqual({ ...haltedExpansionConditionRecord(asTransport), reason: OWN_ERROR_HALT_REASON });
    expect(record.reason).not.toMatch(/transport/iu);
    expect(() => assertRequiredConditionMarkRecords(["UNAUTHORED-BRANCH-HALTED"], [record])).not.toThrow();
  });

  it("a review given up: neutral words that claim neither a transport nor a refused reply, and the same lift path", () => {
    const words = unreviewedPointWords("OWN_ERROR");
    expect(words.hiddenReason).toBe("Cross-maker review could not be made; disclosed as unjudged and excluded from the served number");
    expect(words.derivedReason).toMatch(/^This node's own cross-house review could not be made; /u);
    expect(JSON.stringify(words)).not.toMatch(/transport|repair/iu);
    expect(words.liftPath).toBe(unreviewedPointWords(undefined).liftPath);
  });
});

/**
 * Which legs ask for the skip is wiring inside the runner's run body, which only the end-to-end suite runs
 * (tests/integration/own-error-skip-run.test.ts). As tests/unit/r22-judge-slip-halt.test.ts does for the refusal halt, the unit
 * suite also reads the wiring itself, so a CI run without the integration suites still sees a leg opt in or out.
 */
describe("the runner asks for the skip exactly in the main steps that can go on without one AI", () => {
  const runnerSource = () => readFile(new URL("../../apps/runner/src/index.ts", import.meta.url), "utf8");

  it("a reply, a cross-exchange and a path debate's later root opt in; any other run's root does not", async () => {
    const source = await runnerSource();
    expect(source).toMatch(/const childAttempt = await cooldownAttempt\(\{[\s\S]*?haltsOnContentRefusal: input\.parentNodeId !== null,[\s\S]*?\.\.\.\(input\.parentNodeId !== null \|\| pathsRunPaths !== null\s*\? \{ ownErrorSkip: \{ seat: input\.seat, asked: \(\) => asked\.member \} \} : \{\}\),/u);
  });

  it("every review opts in; root 0, which the debate cannot do without, never does", async () => {
    const source = await runnerSource();
    expect(source).toMatch(/const reviewAttempt = await cooldownAttempt\(\{[\s\S]*?ownErrorSkip: \{ seat: reviewer\.seat, asked: \(\) => asked\.member \},/u);
    const rootZero = /const openFirstPosition = async[\s\S]*?\n {4}\};\n/u.exec(source)?.[0] ?? "";
    expect(rootZero).toContain("callSiteKey: FIRST_POSITION_CALL_SITE_KEY");
    expect(rootZero).not.toContain("ownErrorSkip");
  });
});

/** A database driver's error as `pg` raises one: an untyped error with a five-character state. */
const databaseError = (state: string): Error => Object.assign(new Error("test: the database refused"), { code: state });

describe("an answer our code cannot save: which causes leave out that one turn (saveFailureSkipsOneTurn)", () => {
  it("a cause that repeats: the row's data (22) and the schema's rules (23), and a typed error of ours that would skip a turn", () => {
    for (const state of ["22001", "22P02", "22021", "23502", "23505", "23514", "23503"]) expect(saveFailureSkipsOneTurn(databaseError(state)), state).toBe(true);
    expect(saveFailureSkipsOneTurn(new TypedDomainError("GRAPH_CYCLE_WRITE_REJECTED", "test"))).toBe(true);
    expect(saveFailureSkipsOneTurn(new TypedDomainError("COMPOSITION_UNRESOLVED", "test"))).toBe(false);
  });

  it("a cause that passes keeps today's path: the connection, a rollback or deadlock, resources, a stop, the system, a lock not had", () => {
    for (const state of ["08006", "08003", "40001", "40P01", "53300", "57014", "57P01", "58030", "55P03"]) {
      expect(saveFailureSkipsOneTurn(databaseError(state)), state).toBe(false);
    }
  });

  it("anything else travels too: an error with no database state, another class, and every stop the turn rule keeps", () => {
    expect(saveFailureSkipsOneTurn(Object.assign(new Error("socket"), { code: "ECONNRESET" }))).toBe(false);
    expect(saveFailureSkipsOneTurn(new TypeError("test"))).toBe(false);
    expect(saveFailureSkipsOneTurn(databaseError("55000"))).toBe(false);
    expect(saveFailureSkipsOneTurn(databaseError("42501"))).toBe(false);
    expect(saveFailureSkipsOneTurn(new TypedDomainError("DATABASE_POOL_FAILED", "test"))).toBe(false);
    expect(saveFailureSkipsOneTurn(new TypedDomainError("RUNNER_CLAIM_LOST", "test"))).toBe(false);
    expect(saveFailureSkipsOneTurn(new TypedDomainError("PRIVATE_CONTENT_ERASED", "test"))).toBe(false);
    expect(saveFailureSkipsOneTurn(new MonthWallReachedError(new Date("2026-12-31T00:00:00.000Z")))).toBe(false);
    expect(saveFailureSkipsOneTurn(null)).toBe(false);
  });

  it("the step's book: a turn counted as answered and then left out is taken back, so a step whose every save was refused stops", () => {
    const book = createOwnErrorSkipBook();
    const cover = { seats: ["SUPPORT_ATTACK#0", "SUPPORT_ATTACK#1"], firstRoundTurns: 0 };
    book.ended("EXPANSION", "ANSWERED");
    book.unanswered("EXPANSION");
    book.note("EXPANSION", [0, 0, 2], databaseError("23514"), "SUPPORT_ATTACK#0");
    expect(book.stopEarly("EXPANSION", cover)).toBeNull();
    book.ended("EXPANSION", "ANSWERED");
    book.unanswered("EXPANSION");
    // The same class of the same state is one cause, however its detail differs.
    book.note("EXPANSION", [0, 0, 3], databaseError("23505"), "SUPPORT_ATTACK#1");
    expect(book.stopEarly("EXPANSION", cover)).not.toBeNull();
  });

  it("two different database classes are two faults, not one cause: the step does not stop early", () => {
    const book = createOwnErrorSkipBook();
    book.note("EXPANSION", [0, 0, 2], databaseError("23514"), "SUPPORT_ATTACK#0");
    book.note("EXPANSION", [0, 0, 3], databaseError("22001"), "SUPPORT_ATTACK#1");
    expect(book.stopEarly("EXPANSION", { seats: ["SUPPORT_ATTACK#0", "SUPPORT_ATTACK#1"], firstRoundTurns: 0 })).toBeNull();
  });

  it("the alarm of an answer not saved names the recorded code it is given and says the answer was not saved", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    alarmOwnErrorSkip(databaseError("23514"), { runId: "run", step: "EXPANSION", callSiteKey: "JUDGE:defender:root0:r1:p0", providerRef: null,
      role: "SUPPORT_ATTACK", seatIndex: 0, code: "DEPENDENCY_SQL_23_INTEGRITY_CONSTRAINT", saved: false });
    const line = JSON.parse(String(warn.mock.calls[0]![0])) as Record<string, unknown>;
    expect(line).toMatchObject({ kind: TEAM_ALARM_KIND, alarm: ONE_AI_SKIPPED_OWN_ERROR, code: "DEPENDENCY_SQL_23_INTEGRITY_CONSTRAINT", saved: false });
    expect(JSON.stringify(line)).not.toContain("refused");
  });
});

describe("a typed error at a save: about this one answer, or the run's own state broken (SAVE_STOPS)", () => {
  it("about this one answer leaves the turn out: a point's structure, an edge closing a cycle, a review's number out of range", () => {
    for (const code of ["GRAPH_CHILD_STRUCTURE_INVALID", "GRAPH_ROOT_STRUCTURE_INVALID", "GRAPH_CYCLE_WRITE_REJECTED", "EDGE_BEARING_OUT_OF_RANGE"]) {
      expect(saveFailureSkipsOneTurn(new TypedDomainError(code, "test")), code).toBe(true);
    }
  });

  it("the run's own state broken stops the debate as before, though a turn's own error of that code would be skipped", () => {
    expect([...SAVE_STOPS].sort()).toEqual(["EDGE_INTEGRITY_ERROR", "EDGE_MEASUREMENT_REFUSED", "EDGE_TARGET_MISSING", "GRAPH_PARENT_NOT_FOUND",
      "GRAPH_RUN_MISMATCH", "SPAWN_SLOT_IDENTITY_CONFLICT"]);
    for (const code of SAVE_STOPS) {
      expect(saveFailureSkipsOneTurn(new TypedDomainError(code, "test")), code).toBe(false);
      expect(ownErrorSkipsOneAi(new TypedDomainError(code, "test")), code).toBe(true);
    }
  });
});

describe("the site's waiver of a turn finds the turn's charges written: each is written in the attempt, before the turn ends", () => {
  it("the gateway awaits the charge inside the attempt; the waivers run only after the turn's calls (and its panel) returned", async () => {
    const gateway = await readFile(new URL("../../packages/providers/src/index.ts", import.meta.url), "utf8");
    const charge = gateway.indexOf("await request.costEnvelope?.recordCall({");
    expect(charge).toBeGreaterThan(0);
    expect(gateway.indexOf("chargeWritten = true;", charge)).toBeGreaterThan(charge);
    const runner = await readFile(new URL("../../apps/runner/src/index.ts", import.meta.url), "utf8");
    // A turn skipped inside it: after its whole attempt loop returned.
    expect(runner).toMatch(/outcome = await cooldownAttemptOnce\([\s\S]{0,900}await afterTurnSkipped\(input\.failureScope/u);
    // An answer left out at its save: the save runs on what `authorAndPanel` returned, after the author call and its panel.
    expect(runner).toMatch(/const childSelection = await runNodePanel\(/u);
    expect(runner.indexOf("const childSelection = await runNodePanel(")).toBeLessThan(runner.indexOf("const saveOrLeaveOut = async"));
  });
});
