// V4 start step, Task 57f (the owner's 7 Nov answers, his words: "we need to have a way to continue where it 'broke', and not charge the
// customer again ... Only if we can't re-use, then we need to pay for this ourselves"; cards "Only what never ran" and "Button on the stopped
// page", both Recommended) — A FAILED DEBATE CONTINUES WHERE IT STOPPED, AND THE PERSON PAYS ONLY FOR WHAT NEVER RAN.
//
// POST /v1/runs/{id}/continue, today's month-wall Continue, also continues the person's own FAILED debate when it is continuable: its stop
// was ours, its content is live, it was not set aside by an upload, and it has not been re-opened since it failed. The same work item goes
// back to be claimed and the runner resumes it from what it saved (0119's true resume: every call already answered is replayed, never bought
// again). A call an earlier copy paid for whose answer cannot be re-used is bought again by the copy that continues; the earlier charge is
// then the site's (0165's call waiver), so the person pays each call once, as an unbroken debate would. The FAILED read says `continuable`.
// 57e's `again_of` is gone. Every id, question and figure here is made up.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { RUN_PATH_SET_REFUSALS, RUN_STOPS_NOT_OURS, runMayBeTriedAgain } from "@debateai/battery";
import {
  AskRequestSchema, RUN_CONTINUE_NO_ROOM, RUN_NOT_CONTINUABLE, RunNotContinuedSchema, RunProjectionSchema, createContractClient, type RunProjection
} from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import { buildFramedPrompt, type PromptContract, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway } from "@debateai/providers";
import { runFailureRetriesOnce, runnerTerminalFailureReason } from "@debateai/runner";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import {
  continueFailedRun, continueRoomOf, failedRunContinuable, failedRunContinueStoreOf, failedRunKeepsFailing, readFailedRunMark, RUN_SETUP_CODES,
  RUN_SETUP_FAULTS, runSetupKindOf, setAsideMoves, setAsideNeverContinued, stopIsOurs, stopIsSetAside, stopToldToSupport, type FailedRunContinuePort,
  type FailedRunContinueReads,
  type RunContinueFacts, type RunReopenOutcome
} from "../../apps/api/src/run-continue.js";
import { PATHS_RUN_CODES } from "../../apps/runner/src/paths-run.js";
import { callCreditsOf, createReplayBook, placeOf, recordedCalls, replayingGateway, waiveOpenAt, type RecordedAttempt } from "../../apps/runner/src/run-replay.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const RUN = "44444444-4444-4444-8444-444444444444";
const OWNER = testHttpIdentity("run-continue-owner");
const STOPPED: RunContinueFacts = Object.freeze({
  state: "FAILED", terminal_reason: "RUNNER_EXECUTION_FAILED:PROVIDER_CALL_FAILED", content_live: true, waived: false, settled: false,
  paused: false, reopened: false, failed_continues: 0
});

describe("which stops are ours (the runner's one-retry rule, read from the recorded terminal reason)", () => {
  it("a provider out, a time limit, a fault of ours and a reason recorded without a typed code are ours", () => {
    for (const reason of ["RUNNER_EXECUTION_FAILED:PROVIDER_CALL_FAILED", "RUNNER_EXECUTION_FAILED:RUNNER_TIME_LIMIT_REACHED",
      "RUNNER_EXECUTION_FAILED:UNEXPECTED_ERROR", "RUNNER_EXECUTION_FAILED:UNRECOGNIZED_DOMAIN_ERROR", "RUN_ROLE_ROTATION_INVALID",
      "RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM", "RUNNER_EXECUTION_FAILED:ONE_COMPANY_LEFT_LATER"]) {
      expect(stopIsOurs(reason), reason).toBe(true);
    }
  });

  it("never the person's own act, a spending wall or a step's tries used up; never a set-aside, a debate never queued, or none", () => {
    for (const code of RUN_STOPS_NOT_OURS) {
      expect(stopIsOurs(`RUNNER_EXECUTION_FAILED:${code}`), code).toBe(false);
      expect(stopIsOurs(code), code).toBe(false);
    }
    // Task 57j: nor a set-aside, as recorded or wrapped (the debate's own stop it is not; it continues only where it moves, below).
    for (const reason of ["RUN_SET_ASIDE:BACKSTOP", "RUN_SET_ASIDE:OWNER_STOPPED", "RUNNER_EXECUTION_FAILED:RUN_SET_ASIDE:BACKSTOP",
      "RUN_SETUP_FAILED:COST_RECORD", "RUN_SETUP_FAILED:RELEASE_NOT_SERVED", null, ""]) {
      expect(stopIsOurs(reason), String(reason)).toBe(false);
    }
  });

  it("reads exactly as the runner decided the automatic retry, for every stop the runner records with its code", () => {
    // 0254: INTERNAL_FUNDING_UNAVAILABLE (a team grant's funding the site could not read) is outside the runner's diagnostic alphabet, and
    // was recorded as RUNNER_EXECUTION_FAILED:UNRECOGNIZED_DOMAIN_ERROR, so it read as ours and continuable. A well-formed typed code is now
    // recorded as it is, so this wall reads as not ours, as the retry already read it; every stop below reads as the retry decided.
    expect(runnerTerminalFailureReason(new TypedDomainError("INTERNAL_FUNDING_UNAVAILABLE", "x"))).toBe("RUNNER_EXECUTION_FAILED:INTERNAL_FUNDING_UNAVAILABLE");
    expect(stopIsOurs(runnerTerminalFailureReason(new TypedDomainError("INTERNAL_FUNDING_UNAVAILABLE", "x")))).toBe(false);
    for (const code of [...RUN_STOPS_NOT_OURS, "PROVIDER_CALL_FAILED", "RUNNER_TIME_LIMIT_REACHED", "PROVIDER_CONTENT_UNACCEPTED",
      "PROVIDER_PAGE_TEXT_UNPLACED", "ONE_COMPANY_LEFT_LATER"]) {
      const error = new TypedDomainError(code, code);
      expect(runnerTerminalFailureReason(error), code).toBe(`RUNNER_EXECUTION_FAILED:${code}`);
      expect(stopIsOurs(runnerTerminalFailureReason(error)), code).toBe(runFailureRetriesOnce(error));
    }
    const untyped = new Error("socket hang up");
    expect(stopIsOurs(runnerTerminalFailureReason(untyped))).toBe(runFailureRetriesOnce(untyped));
    expect(runFailureRetriesOnce(untyped)).toBe(true);
  });
});

describe("a debate whose set-up failed: told to support when it is a fault of ours, never continued (0267)", () => {
  it("every code the API and the runner write after RUN_SETUP_FAILED: is classified, and nothing else is", () => {
    const api = readFileSync(new URL("../../apps/api/src/index.ts", import.meta.url), "utf8");
    const union = /type RunSetupStep =([^;]+);/u.exec(api)![1]!;
    const written = new Set([...union.matchAll(/"([A-Z_]+)"/gu)].map((match) => match[1]!));
    for (const match of api.matchAll(/#recordRunSetupFailure\([^,]+,\s*"([A-Z_]+)"\)/gu)) written.add(match[1]!);
    for (const match of api.matchAll(/"RUN_SETUP_FAILED:([A-Z_]+)"/gu)) written.add(match[1]!);
    // What the waker closes a waiting dig with when its place went (0279), one per answer of the database.
    const gone = /const DIG_PLACE_GONE_CODES = Object\.freeze\(\{([^}]+)\}/u.exec(api)![1]!;
    for (const match of gone.matchAll(/: "([A-Z_]+)"/gu)) written.add(match[1]!);
    // The runner's preview gate writes the providers' PREVIEW_TEAM_ONLY, as the API's waker does.
    written.add("PREVIEW_TEAM_ONLY");
    // The database writes the person's own Cancel of a waiting run (0293).
    const cancel = readFileSync(new URL("../../migrations/0293_waiting_run_cancel.sql", import.meta.url), "utf8");
    for (const match of cancel.matchAll(/'RUN_SETUP_FAILED:([A-Z_]+)'/gu)) written.add(match[1]!);
    expect([...written].sort()).toEqual(Object.keys(RUN_SETUP_CODES).sort());
  });

  it("a fault of ours is told to support; a stop that is no fault and a code that cannot tell are not; Continue's rule says no to all", () => {
    expect(RUN_SETUP_FAULTS).toEqual(["ADMISSION_RELEASE", "COST_RECORD", "MODEL_ASSIGNMENT", "ROLE_ROTATION", "START_PATHS", "WAITING_LINE",
      "ROOM_HOLD", "WORK_QUEUE", "DISPATCH"]);
    // A waiting debate's stand-in whose restart failed: no email, the team's list only; the debate keeps its place.
    expect(runSetupKindOf("RUN_SETUP_FAILED:READMISSION")).toBe("STAND_IN");
    expect(stopToldToSupport("RUN_SETUP_FAILED:READMISSION")).toBe(false);
    for (const code of Object.keys(RUN_SETUP_CODES)) {
      const reason = `RUN_SETUP_FAILED:${code}`;
      expect(stopToldToSupport(reason), code).toBe(RUN_SETUP_FAULTS.includes(code));
      expect(stopIsOurs(reason), code).toBe(false);
      expect(failedRunContinuable({ ...STOPPED, terminal_reason: reason }, false), code).toBe(false);
    }
    for (const code of ["PLAN_CHANGED", "CHOICE_UNAVAILABLE", "FUNDING_ENDED", "RELEASE_NOT_SERVED", "PREVIEW_TEAM_ONLY",
      "PUBLIC_DIG_UNDER_REVIEW", "PUBLIC_DIG_NOT_PUBLIC", "PUBLIC_DIG_PARENT_GONE", "CANCELLED_BY_PERSON"]) {
      expect(runSetupKindOf(`RUN_SETUP_FAILED:${code}`), code).toBe("NOT_A_FAULT");
    }
    expect(runSetupKindOf("RUN_SETUP_FAILED:MEMORY_QUESTION")).toBe("UNCLEAR");
    expect(runSetupKindOf("RUN_SETUP_FAILED:A_STEP_NOBODY_LISTED")).toBe("UNCLEAR");
    expect(stopToldToSupport("RUN_SETUP_FAILED:A_STEP_NOBODY_LISTED")).toBe(false);
    expect(runSetupKindOf("PROVIDER_CALL_FAILED")).toBeNull();
    // Every stop that is ours is still told, exactly as before.
    for (const reason of ["RUNNER_EXECUTION_FAILED:PROVIDER_CALL_FAILED", "UNRECOGNIZED_DOMAIN_ERROR", null, "", "RUN_SET_ASIDE:BACKSTOP",
      ...[...RUN_STOPS_NOT_OURS, ...RUN_PATH_SET_REFUSALS]]) {
      expect(stopToldToSupport(reason), String(reason)).toBe(stopIsOurs(reason));
    }
  });
});

describe("whether a failed debate is continuable (one pure rule the read and the route share)", () => {
  it("the person's own FAILED debate, stopped on our side, live, never set aside and not re-opened", () => {
    expect(failedRunContinuable(STOPPED)).toBe(true);
    // A debate that failed before Task 57e's retry existed is read the same way: nothing here asks for a retry row.
    expect(failedRunContinuable({ ...STOPPED, terminal_reason: "RUNNER_EXECUTION_FAILED:UNEXPECTED_ERROR" })).toBe(true);
  });

  it("not another's (no facts), not erased, not a wall or the person's act, not set aside, not settled, not paused, not running", () => {
    expect(failedRunContinuable(null)).toBe(false);
    expect(failedRunContinuable({ ...STOPPED, content_live: false })).toBe(false);
    expect(failedRunContinuable({ ...STOPPED, terminal_reason: "RUNNER_EXECUTION_FAILED:PRIVATE_CONTENT_ERASED" })).toBe(false);
    expect(failedRunContinuable({ ...STOPPED, terminal_reason: "RUNNER_EXECUTION_FAILED:PERSON_ALLOWANCE_REACHED" })).toBe(false);
    expect(failedRunContinuable({ ...STOPPED, terminal_reason: "CALL_BUDGET_EXHAUSTED", settled: true })).toBe(false);
    // Task 57j: a set-aside only where Continue moves it to this release (below); the waiver alone no longer refuses.
    expect(failedRunContinuable({ ...STOPPED, terminal_reason: "RUN_SET_ASIDE:BACKSTOP", waived: true })).toBe(false);
    expect(failedRunContinuable({ ...STOPPED, paused: true })).toBe(false);
    for (const state of ["NONE", "OPEN", "DONE"] as const) expect(failedRunContinuable({ ...STOPPED, state, reopened: true })).toBe(false);
  });
});

/**
 * Task 57h (the 57f/57g review; the owner's 7 Nov words "Only if we can't re-use, then we need to pay for this ourselves") — TWO STOPS THAT
 * CONTINUE CAN NEVER GET PAST. A debate's own call budget used up (RUN_COST_ENVELOPE_EXHAUSTED, its attempt ceiling, beside its money
 * ceiling) is a limit the debate reached: never retried, never continued. A path debate's claim-time refusal that its stored set makes final
 * (no set, a menu the contract refuses, more paths than its receipt priced) meets every copy again: never continued (0165 gives its list
 * charge back, tests/integration/pre-start-charge-database.test.ts).
 */
describe("Task 57h: a debate's own call budget, and a path set that can never run, are never continued", () => {
  const ENVELOPE = "RUN_COST_ENVELOPE_EXHAUSTED";

  it("the attempt ceiling is a limit the debate reached: not ours, never retried, never continuable", () => {
    expect(RUN_STOPS_NOT_OURS.has(ENVELOPE)).toBe(true);
    const error = new TypedDomainError(ENVELOPE, ENVELOPE);
    expect(runFailureRetriesOnce(error)).toBe(false);
    expect(runnerTerminalFailureReason(error)).toBe(`RUNNER_EXECUTION_FAILED:${ENVELOPE}`);
    expect(stopIsOurs(runnerTerminalFailureReason(error))).toBe(false);
    expect(failedRunContinuable({ ...STOPPED, terminal_reason: runnerTerminalFailureReason(error) })).toBe(false);
  });

  it("the path-set refusals are the runner's terminal codes, recorded as they are; none is ever continuable", () => {
    expect([...RUN_PATH_SET_REFUSALS].sort()).toEqual([PATHS_RUN_CODES.noSet, PATHS_RUN_CODES.menuInvalid, PATHS_RUN_CODES.overReceipt].sort());
    for (const code of RUN_PATH_SET_REFUSALS) {
      expect(stopIsOurs(code), code).toBe(false);
      expect(failedRunContinuable({ ...STOPPED, terminal_reason: code }), code).toBe(false);
    }
  });

  it("the press: NOT_CONTINUABLE for each, nothing re-opened or woken", async () => {
    const input = { ownerRef: OWNER.authenticated.ownerRef, runId: RUN, now: new Date("2026-11-07T08:00:00.000Z") };
    for (const reason of [`RUNNER_EXECUTION_FAILED:${ENVELOPE}`, ...RUN_PATH_SET_REFUSALS]) {
      const { store } = storeOver({ ...STOPPED, terminal_reason: reason });
      const wake = vi.fn(async () => undefined);
      await expect(continueFailedRun(input, { store, room: { continueHasRoom: async () => true }, wake: { wake } }), reason)
        .resolves.toEqual({ kind: "NOT_CONTINUABLE" });
      expect(store.reopen, reason).not.toHaveBeenCalled();
      expect(wake, reason).not.toHaveBeenCalled();
    }
  });
});

/**
 * Task 57j (the owner's answer of 7 Nov afternoon, "Continue, they pay the rest"; it supersedes 57f's ruling that a set-aside is not
 * continued) — A DEBATE AN UPDATE SET ASIDE CONTINUES WHERE IT STOPPED. Continue moves the debate to this release (the route's hand-over), so
 * it is continuable exactly where it would move: on its own release the same wall (a retired runner, a version it cannot run, the owner's
 * stop) would meet it again. The waiver no longer refuses Continue: what ran before the set-aside stays the
 * site's, what runs after Continue is the person's (0168).
 */
describe("Task 57j: a debate an update set aside continues where it stopped, only where Continue moves it to this release", () => {
  // A debate admitted on the AIs of one company and set aside by a release that cannot run it is one too: Continue moves it only
  // to a release that is current.
  const SET_ASIDE = ["RUN_SET_ASIDE:BACKSTOP", "RUN_SET_ASIDE:SETTINGS_VERSION_UNSUPPORTED", "RUN_SET_ASIDE:OWNER_STOPPED",
    "RUNNER_EXECUTION_FAILED:RUN_SET_ASIDE:BACKSTOP", "RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED"] as const;
  const input = { ownerRef: OWNER.authenticated.ownerRef, runId: RUN, now: new Date("2026-11-07T08:00:00.000Z") };
  const destination = Object.freeze({ releaseKey: "r23-aaaaaaaaaaaa", registerVersion: 7 });
  const moving = { destinationOf: async () => destination, resumeInRelease: async () => "RECORDED" as const };
  const staying = { destinationOf: async () => null, resumeInRelease: async () => "RECORDED" as const };

  it("a set-aside reads as one as recorded or as the runner's catch wraps it; nothing else is a set-aside", () => {
    for (const reason of SET_ASIDE) {
      expect(stopIsSetAside(reason), reason).toBe(true);
      expect(stopIsOurs(reason), reason).toBe(false);
    }
    for (const reason of [STOPPED.terminal_reason, "RUN_SETUP_FAILED:RELEASE_NOT_SERVED", "RUNNER_EXECUTION_FAILED:PERSON_ALLOWANCE_REACHED", null, ""]) {
      expect(stopIsSetAside(reason), String(reason)).toBe(false);
    }
  });

  it("continuable only where Continue moves it; the other conditions hold as for any stop; the waiver alone never refuses", () => {
    for (const reason of SET_ASIDE) {
      const facts = { ...STOPPED, terminal_reason: reason, waived: true };
      expect(failedRunContinuable(facts), reason).toBe(false);
      expect(failedRunContinuable(facts, true), reason).toBe(true);
      for (const other of [{ content_live: false }, { settled: true }, { paused: true }, { state: "OPEN" as const }]) {
        expect(failedRunContinuable({ ...facts, ...other }, true), `${reason} ${JSON.stringify(other)}`).toBe(false);
      }
    }
    // A continued set-aside debate that then stopped on our side keeps its waiver row: it continues like any.
    expect(failedRunContinuable({ ...STOPPED, waived: true })).toBe(true);
    // Moving changes nothing for a stop that is not a set-aside.
    expect(failedRunContinuable({ ...STOPPED, terminal_reason: "RUNNER_EXECUTION_FAILED:PERSON_ALLOWANCE_REACHED" }, true)).toBe(false);
  });

  it("the press: moved and re-opened in one step where the hand-over has a destination; NOT_CONTINUABLE on its own release or with no hand-over", async () => {
    for (const reason of SET_ASIDE) {
      const { store, reopened } = storeOver({ ...STOPPED, terminal_reason: reason, waived: true });
      const wake = vi.fn(async () => undefined);
      await expect(continueFailedRun(input, { store, handover: moving, wake: { wake } }), reason).resolves.toEqual({ kind: "CONTINUING" });
      expect(reopened, reason).toEqual([destination]);
      expect(wake, reason).toHaveBeenCalledWith(RUN);
      for (const handover of [staying, undefined]) {
        const refused = storeOver({ ...STOPPED, terminal_reason: reason, waived: true });
        await expect(continueFailedRun(input, { store: refused.store, ...(handover === undefined ? {} : { handover }) }), reason)
          .resolves.toEqual({ kind: "NOT_CONTINUABLE" });
        expect(refused.store.reopen, reason).not.toHaveBeenCalled();
      }
    }
    // No room for the rest: NO_ROOM, as for any stop.
    const { store } = storeOver({ ...STOPPED, terminal_reason: "RUN_SET_ASIDE:BACKSTOP", waived: true });
    await expect(continueFailedRun(input, { store, handover: moving, room: { continueHasRoom: async () => false } })).resolves.toEqual({ kind: "NO_ROOM" });
    expect(store.reopen).not.toHaveBeenCalled();
  });
});

/**
 * A path debate admitted with several companies that had only one company's AIs left when the runner first picked it up is set aside
 * (RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP) with its whole quota given back, and the person asks again. Unlike every other set-aside it is
 * never continued: not on its own release, and not where Continue would move it to a newer one.
 */
describe("one company left at the first pickup: a set-aside that is never continued, on any release", () => {
  const AT_PICKUP = ["RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP", "RUNNER_EXECUTION_FAILED:RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP"] as const;
  const input = { ownerRef: OWNER.authenticated.ownerRef, runId: RUN, now: new Date("2026-12-21T08:00:00.000Z") };
  const moving = { destinationOf: async () => Object.freeze({ releaseKey: "r24-bbbbbbbbbbbb", registerVersion: 8 }),
    resumeInRelease: async () => "RECORDED" as const };

  it("reads as a set-aside, never ours, never moved; every other set-aside still moves", () => {
    for (const reason of AT_PICKUP) {
      expect(stopIsSetAside(reason), reason).toBe(true);
      expect(stopIsOurs(reason), reason).toBe(false);
      expect(setAsideNeverContinued(reason), reason).toBe(true);
      expect(setAsideMoves(reason, true), reason).toBe(false);
      const facts = { ...STOPPED, terminal_reason: reason, waived: true };
      expect(failedRunContinuable(facts), reason).toBe(false);
      expect(failedRunContinuable(facts, true), reason).toBe(false);
      expect(failedRunKeepsFailing({ ...facts, failed_continues: 2 }, true), reason).toBe(false);
    }
    for (const reason of ["RUN_SET_ASIDE:OWNER_STOPPED", "RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED", "RUN_SET_ASIDE:BACKSTOP"]) {
      expect(setAsideNeverContinued(reason), reason).toBe(false);
      expect(setAsideMoves(reason, true), reason).toBe(true);
      expect(setAsideMoves(reason, false), reason).toBe(false);
    }
    for (const reason of [STOPPED.terminal_reason, null, "", "ONE_COMPANY_AT_PICKUP"]) expect(setAsideNeverContinued(reason), String(reason)).toBe(false);
  });

  it("the press: NOT_CONTINUABLE where the hand-over would move it to a newer release, on its own release and with no hand-over", async () => {
    for (const reason of AT_PICKUP) {
      for (const handover of [moving, { ...moving, destinationOf: async () => null }, undefined]) {
        const { store } = storeOver({ ...STOPPED, terminal_reason: reason, waived: true });
        const wake = vi.fn(async () => undefined);
        await expect(continueFailedRun(input, { store, wake: { wake }, ...(handover === undefined ? {} : { handover }) }), reason)
          .resolves.toEqual({ kind: "NOT_CONTINUABLE" });
        expect(store.reopen, reason).not.toHaveBeenCalled();
        expect(wake, reason).not.toHaveBeenCalled();
      }
    }
  });

  it("the read's mark: the plain failed page, never CONTINUABLE nor KEEPS_FAILING, wherever it would move", async () => {
    for (const reason of AT_PICKUP) {
      for (const failed of [0, 2]) {
        const { store } = storeOver({ ...STOPPED, terminal_reason: reason, waived: true, failed_continues: failed });
        expect(await readFailedRunMark(input, { store, handover: moving }), reason).toBeNull();
        expect(await readFailedRunMark(input, { store }), reason).toBeNull();
      }
    }
  });
});

/**
 * Task 57m (the owner's 8 Nov words: "if it keeps failing we shouldn't tell the user that it can continue, because he clearly cannot. We
 * should stop after 2 continues that fail"; "Yes, same rule" for a whole debate) — AFTER TWO CONTINUES THAT FAIL, NO MORE CONTINUE. The facts'
 * `failed_continues` (0168) counts the re-opens that ended FAILED again; at 2 the rule says no, for a first question and a dig alike (the
 * facts are the same for both), and the read says why (`keeps_failing`), only when nothing else would refuse it.
 */
describe("Task 57m: after two continues that fail, Continue is no longer offered", () => {
  const input = { ownerRef: OWNER.authenticated.ownerRef, runId: RUN, now: new Date("2026-11-08T08:00:00.000Z") };

  it("continuable after 0 or 1 failed continues; not after 2 or more", () => {
    expect(failedRunContinuable({ ...STOPPED, failed_continues: 0 })).toBe(true);
    expect(failedRunContinuable({ ...STOPPED, failed_continues: 1, reopened: true })).toBe(true);
    expect(failedRunContinuable({ ...STOPPED, failed_continues: 2, reopened: true })).toBe(false);
    expect(failedRunContinuable({ ...STOPPED, failed_continues: 3, reopened: true })).toBe(false);
    // A set-aside that would move counts the same (the database already leaves every update's set-aside out of the count, below).
    const setAside = { ...STOPPED, terminal_reason: "RUN_SET_ASIDE:BACKSTOP", waived: true, reopened: true };
    expect(failedRunContinuable({ ...setAside, failed_continues: 1 }, true)).toBe(true);
    expect(failedRunContinuable({ ...setAside, failed_continues: 2 }, true)).toBe(false);
  });

  it("the mark only for this reason: every other condition holds and two continues failed", () => {
    expect(failedRunKeepsFailing({ ...STOPPED, failed_continues: 2, reopened: true })).toBe(true);
    expect(failedRunKeepsFailing({ ...STOPPED, failed_continues: 3, reopened: true })).toBe(true);
    for (const count of [0, 1]) expect(failedRunKeepsFailing({ ...STOPPED, failed_continues: count }), String(count)).toBe(false);
    for (const other of [{ content_live: false }, { settled: true }, { paused: true }, { state: "OPEN" as const },
      { terminal_reason: "RUNNER_EXECUTION_FAILED:PERSON_ALLOWANCE_REACHED" }, { terminal_reason: "RUN_SET_ASIDE:BACKSTOP", waived: true },
      { terminal_reason: PATHS_RUN_CODES.noSet }]) {
      const facts = { ...STOPPED, failed_continues: 2, reopened: true, ...other };
      expect(failedRunKeepsFailing(facts), JSON.stringify(other)).toBe(false);
      expect(failedRunContinuable(facts), JSON.stringify(other)).toBe(false);
    }
    expect(failedRunKeepsFailing(null)).toBe(false);
    // A set-aside: only where it would move (else it is refused for another reason, and no mark).
    const setAside = { ...STOPPED, terminal_reason: "RUN_SET_ASIDE:BACKSTOP", waived: true, failed_continues: 3, reopened: true };
    expect(failedRunKeepsFailing(setAside, true)).toBe(true);
    expect(failedRunKeepsFailing(setAside, false)).toBe(false);
  });

  it("the runner, while a copy runs, foresees what the read says once that copy failed (the end game's last try)", () => {
    // Its automatic retry used, the copy that runs is the first turn's retry or the `n`th Continue's: failing again adds one failed continue to the latter.
    for (const before of [0, 1, 2, 3]) for (const reopened of [false, true]) {
      if (!reopened && before > 0) continue;
      const failed = { ...STOPPED, reopened, failed_continues: before + (reopened ? 1 : 0) };
      expect(runMayBeTriedAgain({ retried: true, reopened, failedContinues: before }), `${String(before)} ${String(reopened)}`).toBe(failedRunContinuable(failed));
    }
    // Before the automatic retry it is always tried again; a debate nobody owns is never continued.
    expect(runMayBeTriedAgain({ retried: false, reopened: true, failedContinues: 5 })).toBe(true);
    expect(runMayBeTriedAgain({ retried: true, reopened: false, failedContinues: null })).toBe(false);
  });

  it("Task 57m-fix: `failed_continues` is the database's exact count (0168 leaves out every re-open an update set aside, the newest and the earlier ones), so nothing more is taken off here", () => {
    const setAsideNow = { ...STOPPED, terminal_reason: "RUN_SET_ASIDE:BACKSTOP", waived: true, reopened: true };
    // One continue that failed on our side, then set aside by an upload (the database says 1): it moves on.
    expect(failedRunContinuable({ ...setAsideNow, failed_continues: 1 }, true)).toBe(true);
    expect(failedRunKeepsFailing({ ...setAsideNow, failed_continues: 1 }, true)).toBe(false);
    // Two continues that failed on our side, then set aside (the database says 2): it keeps failing.
    expect(failedRunContinuable({ ...setAsideNow, failed_continues: 2 }, true)).toBe(false);
    expect(failedRunKeepsFailing({ ...setAsideNow, failed_continues: 2 }, true)).toBe(true);
  });

  it("the press: NOT_CONTINUABLE after two failed continues, nothing re-opened or woken", async () => {
    const { store } = storeOver({ ...STOPPED, failed_continues: 2, reopened: true });
    const wake = vi.fn(async () => undefined);
    await expect(continueFailedRun(input, { store, room: { continueHasRoom: async () => true }, wake: { wake } })).resolves.toEqual({ kind: "NOT_CONTINUABLE" });
    expect(store.reopen).not.toHaveBeenCalled();
    expect(wake).not.toHaveBeenCalled();
    // After one, it still continues.
    const once = storeOver({ ...STOPPED, failed_continues: 1, reopened: true });
    await expect(continueFailedRun(input, { store: once.store })).resolves.toEqual({ kind: "CONTINUING" });
  });

  it("the read's verdict: CONTINUABLE, KEEPS_FAILING (only for this reason) or null", async () => {
    const over = (facts: RunContinueFacts | null) => readFailedRunMark({ ownerRef: OWNER.authenticated.ownerRef, runId: RUN },
      { store: { readContinue: async () => facts, readGradedOlderWay: async () => false, reopen: async () => "NOT_FAILED" as const } });
    expect(await over(STOPPED)).toBe("CONTINUABLE");
    expect(await over({ ...STOPPED, failed_continues: 2, reopened: true })).toBe("KEEPS_FAILING");
    expect(await over({ ...STOPPED, failed_continues: 2, reopened: true, content_live: false })).toBeNull();
    expect(await over(null)).toBeNull();
  });

  it("migration 0261: ENDED once the team ended it, whatever else holds; a closing account never reads KEEPS_FAILING", async () => {
    const readEnd = vi.fn(async () => ({ ended: false, account_closing: false }));
    const over = (facts: RunContinueFacts | null, end: { ended: boolean; account_closing: boolean } | null) => {
      readEnd.mockImplementation(async () => end as never);
      return readFailedRunMark({ ownerRef: OWNER.authenticated.ownerRef, runId: RUN },
        { store: { readContinue: async () => facts, readEnd, readGradedOlderWay: async () => false, reopen: async () => "NOT_FAILED" as const } });
    };
    const keepsFailing = { ...STOPPED, failed_continues: 2, reopened: true };
    expect(await over(keepsFailing, { ended: true, account_closing: false })).toBe("ENDED");
    expect(await over({ ...keepsFailing, failed_continues: 7 }, { ended: true, account_closing: true })).toBe("ENDED");
    expect(await over(keepsFailing, { ended: false, account_closing: false })).toBe("KEEPS_FAILING");
    // A closing account: the team's Reopen is refused for it, so no promise that it continues by itself; the plain failed page.
    expect(await over(keepsFailing, { ended: false, account_closing: true })).toBeNull();
    // Its own Continue is its own act: still offered while the account is open to it.
    expect(await over(STOPPED, { ended: false, account_closing: true })).toBe("CONTINUABLE");
    // Not read at all for a debate that is not failed; a store without the read reads as before.
    readEnd.mockClear();
    expect(await over({ ...STOPPED, state: "OPEN", terminal_reason: null, reopened: true }, { ended: true, account_closing: false })).toBeNull();
    expect(readEnd).not.toHaveBeenCalled();
  });
});

/**
 * A store over one debate: FAILED until re-opened once, then open (CONTINUING); `owner` reads it, anyone else reads nothing.
 * `older`: the debate was graded the older way (its receipt has no engine member).
 */
function storeOver(facts: RunContinueFacts, owner = OWNER.authenticated.ownerRef, older = false) {
  let current: RunContinueFacts = facts;
  const reopened: unknown[] = [];
  const store: FailedRunContinuePort = {
    readContinue: async (ownerRef, runId) => ownerRef === owner && runId === RUN ? current : null,
    readGradedOlderWay: vi.fn(async (runId: string) => runId === RUN && older),
    reopen: vi.fn(async (ownerRef: string, runId: string, destination): Promise<RunReopenOutcome> => {
      if (ownerRef !== owner || runId !== RUN) return "NOT_OWNED";
      if (current.state === "OPEN" && current.reopened) return "CONTINUING";
      if (current.state !== "FAILED") return "NOT_FAILED";
      reopened.push(destination);
      current = Object.freeze({ ...current, state: "OPEN", terminal_reason: null, reopened: true });
      return "RECORDED";
    })
  };
  return { store, reopened };
}

describe("the older grading is retired: a debate graded the older way is never continued", () => {
  const now = new Date("2026-11-07T08:00:00.000Z");
  const input = { ownerRef: OWNER.authenticated.ownerRef, runId: RUN, now };

  it("the press: NOT_CONTINUABLE before the room is asked, nothing re-opened or woken; every other stop of the same kind continues", async () => {
    const room = { continueHasRoom: vi.fn(async () => true) };
    const wake = vi.fn(async () => undefined);
    for (const facts of [STOPPED, { ...STOPPED, terminal_reason: "RUN_SET_ASIDE:BACKSTOP", waived: true }]) {
      const older = storeOver(facts, OWNER.authenticated.ownerRef, true);
      const handover = { destinationOf: async () => ({ releaseKey: "r23-aaaaaaaaaaaa", registerVersion: 7 }), resumeInRelease: async () => "RECORDED" as const };
      await expect(continueFailedRun(input, { store: older.store, room, wake: { wake }, handover })).resolves.toEqual({ kind: "NOT_CONTINUABLE" });
      expect(older.store.readGradedOlderWay).toHaveBeenCalledWith(RUN);
      expect(older.store.reopen).not.toHaveBeenCalled();
    }
    expect(room.continueHasRoom).not.toHaveBeenCalled();
    expect(wake).not.toHaveBeenCalled();
    // Control: the same stop on the new grading continues.
    const newer = storeOver(STOPPED);
    await expect(continueFailedRun(input, { store: newer.store, room, wake: { wake } })).resolves.toEqual({ kind: "CONTINUING" });
  });

  it("a debate that is not FAILED is never asked about its grading: the month wall's path and a continuing one answer as before", async () => {
    for (const facts of [{ ...STOPPED, state: "DONE" as const, terminal_reason: null }, { ...STOPPED, state: "OPEN" as const, terminal_reason: null, reopened: true }]) {
      const { store } = storeOver(facts, OWNER.authenticated.ownerRef, true);
      await continueFailedRun(input, { store });
      expect(store.readGradedOlderWay).not.toHaveBeenCalled();
    }
  });

  it("the read's mark: neither CONTINUABLE nor KEEPS_FAILING (the plain failed page); ENDED still reads ENDED", async () => {
    const mark = (facts: RunContinueFacts, end: { ended: boolean; account_closing: boolean } | null = null) => {
      const { store } = storeOver(facts, OWNER.authenticated.ownerRef, true);
      return readFailedRunMark({ ownerRef: OWNER.authenticated.ownerRef, runId: RUN },
        { store: { ...store, readEnd: async () => end } });
    };
    expect(await mark(STOPPED)).toBeNull();
    expect(await mark({ ...STOPPED, failed_continues: 2, reopened: true })).toBeNull();
    expect(await mark(STOPPED, { ended: true, account_closing: false })).toBe("ENDED");
    // Control: the same facts on the new grading.
    expect(await readFailedRunMark({ ownerRef: OWNER.authenticated.ownerRef, runId: RUN }, { store: storeOver(STOPPED).store })).toBe("CONTINUABLE");
  });
});

describe("the Continue store as main.ts wires it (failedRunContinueStoreOf over the database's reads)", () => {
  const now = new Date("2026-11-07T08:00:00.000Z");
  const input = { ownerRef: OWNER.authenticated.ownerRef, runId: RUN, now };
  /** The repository's reads over one FAILED debate of the owner's, whose receipt read answers `older`. */
  const readsOver = (older: boolean | null) => {
    const reopened: unknown[] = [];
    const reads: FailedRunContinueReads = {
      readRunContinue: async (ownerRef, runId) => ownerRef === OWNER.authenticated.ownerRef && runId === RUN ? STOPPED : null,
      readRunGradedOlderWay: async () => older,
      readRunEnd: async () => ({ ended: false, account_closing: false }),
      continueFailedRun: async (ownerRef, runId, toReleaseKey, toRegisterVersion) => {
        reopened.push([ownerRef, runId, toReleaseKey, toRegisterVersion]);
        return "RECORDED";
      }
    };
    return { reads, reopened };
  };

  it("a receipt without the engine member refuses Continue; one with it, or a run the read cannot see, continues", async () => {
    const older = readsOver(true);
    expect(await failedRunContinueStoreOf(older.reads).readGradedOlderWay(RUN)).toBe(true);
    await expect(continueFailedRun(input, { store: failedRunContinueStoreOf(older.reads) })).resolves.toEqual({ kind: "NOT_CONTINUABLE" });
    expect(older.reopened).toEqual([]);
    for (const answer of [false, null]) {
      const newer = readsOver(answer);
      expect(await failedRunContinueStoreOf(newer.reads).readGradedOlderWay(RUN), String(answer)).toBe(false);
      await expect(continueFailedRun(input, { store: failedRunContinueStoreOf(newer.reads) })).resolves.toEqual({ kind: "CONTINUING" });
      expect(newer.reopened).toEqual([[OWNER.authenticated.ownerRef, RUN, null, null]]);
    }
  });

  it("a read that throws is not caught: the press rejects, nothing is re-opened", async () => {
    const failing = readsOver(true);
    const reads: FailedRunContinueReads = { ...failing.reads, readRunGradedOlderWay: async () => { throw new Error("DATABASE_DOWN"); } };
    await expect(continueFailedRun(input, { store: failedRunContinueStoreOf(reads) })).rejects.toThrow("DATABASE_DOWN");
    expect(failing.reopened).toEqual([]);
  });

  it("main.ts hands its Continue the builder over the repository, and the repository's read asks for the engine member by name", () => {
    const main = readFileSync(new URL("../../apps/api/src/main.ts", import.meta.url), "utf8");
    expect(main).toContain("store: failedRunContinueStoreOf(new PostgresDigModelRepository(pool)),");
    expect(main).not.toContain("readGradedOlderWay");
    const repository = readFileSync(new URL("../../packages/db/src/dig-model.ts", import.meta.url), "utf8");
    expect(repository).toContain("\"SELECT NOT (envelope_basis ? 'engine') AS older FROM core.run WHERE run_id = $1\", [runId]");
  });
});

describe("continueFailedRun", () => {
  const now = new Date("2026-11-07T08:00:00.000Z");
  const input = { ownerRef: OWNER.authenticated.ownerRef, runId: RUN, now };

  it("re-opens a continuable debate once and wakes its runner; a second press while it runs is CONTINUING with nothing re-opened again", async () => {
    const { store, reopened } = storeOver(STOPPED);
    const wake = vi.fn(async () => undefined);
    await expect(continueFailedRun(input, { store, room: { continueHasRoom: async () => true }, wake: { wake } })).resolves.toEqual({ kind: "CONTINUING" });
    await expect(continueFailedRun(input, { store, room: { continueHasRoom: async () => true }, wake: { wake } })).resolves.toEqual({ kind: "CONTINUING" });
    expect(reopened).toEqual([null]);
    expect(store.reopen).toHaveBeenCalledTimes(1);
    expect(wake).toHaveBeenCalledTimes(2);
    expect(wake).toHaveBeenCalledWith(RUN);
  });

  it("another account's debate is NOT_FOUND and nothing is re-opened", async () => {
    const { store } = storeOver(STOPPED, "someone-else");
    await expect(continueFailedRun(input, { store })).resolves.toEqual({ kind: "NOT_FOUND" });
    expect(store.reopen).not.toHaveBeenCalled();
  });

  it("a debate that is not FAILED and was not re-opened is NOT_FAILED (the route's month-wall path answers it, as today)", async () => {
    for (const state of ["NONE", "OPEN", "DONE"] as const) {
      const { store } = storeOver({ ...STOPPED, state, terminal_reason: null });
      await expect(continueFailedRun(input, { store })).resolves.toEqual({ kind: "NOT_FAILED" });
      expect(store.reopen).not.toHaveBeenCalled();
    }
  });

  it("a debate paused at the month wall is NOT_FAILED whatever its work item says (a continued one that reached the wall too): never woken here", async () => {
    for (const facts of [{ ...STOPPED, paused: true }, { ...STOPPED, state: "OPEN" as const, terminal_reason: null, paused: true, reopened: true }]) {
      const { store } = storeOver(facts);
      const wake = vi.fn(async () => undefined);
      await expect(continueFailedRun(input, { store, wake: { wake } })).resolves.toEqual({ kind: "NOT_FAILED" });
      expect(store.reopen).not.toHaveBeenCalled();
      expect(wake).not.toHaveBeenCalled();
    }
  });

  it("a failed debate that is not continuable is NOT_CONTINUABLE, nothing re-opened", async () => {
    for (const facts of [{ ...STOPPED, content_live: false }, { ...STOPPED, terminal_reason: "RUNNER_EXECUTION_FAILED:DAILY_COST_ENVELOPE_REACHED" },
      { ...STOPPED, terminal_reason: "RUNNER_EXECUTION_FAILED:PRIVATE_CONTENT_ERASED" }, { ...STOPPED, terminal_reason: "RUN_SET_ASIDE:BACKSTOP", waived: true }]) {
      const { store } = storeOver(facts);
      await expect(continueFailedRun(input, { store })).resolves.toEqual({ kind: "NOT_CONTINUABLE" });
      expect(store.reopen).not.toHaveBeenCalled();
    }
  });

  it("no room for the rest (the person's quota or the day's pot): NO_ROOM, nothing re-opened", async () => {
    const { store } = storeOver(STOPPED);
    await expect(continueFailedRun(input, { store, room: { continueHasRoom: async () => false } })).resolves.toEqual({ kind: "NO_ROOM" });
    expect(store.reopen).not.toHaveBeenCalled();
  });

  it("an older release's debate is handed over to this one in the same step; an upload switching over answers TRY_AGAIN", async () => {
    const destination = Object.freeze({ releaseKey: "r23-aaaaaaaaaaaa", registerVersion: 7 });
    const handover = { destinationOf: async () => destination, resumeInRelease: async () => "RECORDED" as const };
    const { store, reopened } = storeOver(STOPPED);
    await expect(continueFailedRun(input, { store, handover })).resolves.toEqual({ kind: "CONTINUING" });
    expect(reopened).toEqual([destination]);
    for (const outcome of ["NOT_CURRENT", "VERSION_NOT_PASSED"] as const) {
      const busy: FailedRunContinuePort = { readContinue: async () => STOPPED, readGradedOlderWay: async () => false, reopen: async () => outcome };
      await expect(continueFailedRun(input, { store: busy, handover })).resolves.toEqual({ kind: "TRY_AGAIN" });
    }
  });

  it("a wake that fails is only logged, with a fixed kind and a code", async () => {
    const { store } = storeOver(STOPPED);
    const lines: string[] = [];
    const wake = { wake: async () => { throw Object.assign(new Error("hatchet down"), { code: "HATCHET_UNAVAILABLE" }); } };
    await expect(continueFailedRun(input, { store, wake, log: (line) => lines.push(line) })).resolves.toEqual({ kind: "CONTINUING" });
    expect(lines).toEqual([JSON.stringify({ kind: "DEBATEAI_RUN_CONTINUE_WAKE", event: "WAKE_FAILED", code: "HATCHET_UNAVAILABLE" })]);
  });
});

describe("the continue room: the person's quota and the day's pot", () => {
  const now = new Date("2026-11-07T08:00:00.000Z");
  it("room only while the person's pool is not empty and the site's day is below its ceiling", async () => {
    const days: string[] = [];
    const room = (empty: boolean, spent: number) => continueRoomOf({
      personPool: async () => ({ empty }), daySpentMicros: async (day) => { days.push(day); return spent; }, dailyCeilingMicros: 1_000
    });
    expect(await room(false, 999).continueHasRoom("owner", now)).toBe(true);
    expect(await room(true, 0).continueHasRoom("owner", now)).toBe(false);
    expect(await room(false, 1_000).continueHasRoom("owner", now)).toBe(false);
    expect(days[0]).toBe("2026-11-07");
  });
});

// ── The money: a call an earlier copy paid for and cannot hand back is the site's once it is bought again ─────────────────────────────

const artifact = (content: string, attempt = 1) => Object.freeze({
  rawText: JSON.stringify({ id: "x", model: "vendor/model-1", usage: { prompt_tokens: 10, completion_tokens: 5 },
    choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] }),
  provider: "openai-compatible-http", modelId: "vendor/model-1", maker: "vendor", modelVersion: "vendor/model-1", thinkingTokens: null, attempt
});
let sequence = 0;
const attempt = (input: Partial<RecordedAttempt> & Pick<RecordedAttempt, "callSiteKey" | "outcome" | "promptFingerprint">): RecordedAttempt => {
  sequence += 1;
  return Object.freeze({ actorRef: "preview:vendor", ledgerEntryRef: `entry-${String(sequence)}`, rawArtifactRef: `artifact-${String(sequence)}`,
    thinkingLevel: null, artifact: null, attemptId: `attempt-${String(sequence)}`, charged: true, ...input });
};
const bookOf = (attempts: readonly RecordedAttempt[]) => createReplayBook({ calls: recordedCalls(attempts), earlierNodes: [],
  credits: callCreditsOf(attempts) });
const CONTRACT: PromptContract = Object.freeze({ contractId: "test.continue.v1", instruction: "Judge the statement on its merits.",
  answerForm: "Return only one JSON object." });
// Every call frames its packet afresh (its own fence and canary), as a later copy's call does.
const packetOf = (text: string) => buildFramedPrompt({ contract: CONTRACT, material: [{ name: "question_line", content: text }] }).packet;
const fp = (text: string): string => canonicalPromptFingerprint(packetOf(text).messages);
const request = (callSiteKey: string, text: string): ProviderCallRequest => ({
  runId: RUN, subjectItemId: "item", callSiteKey, role: "JUDGE", lane: "served", bound: { maxAttempts: 3, deadlineMs: 1000, tokenCeiling: 100 },
  contractHash: "contract", providerRef: "preview:vendor", packet: packetOf(text)
});
function vendor(fails = false) {
  const sent: string[] = [];
  const inner: ProviderGateway = {
    call: async (call: ProviderCallRequest): Promise<ProviderCallResult> => {
      sent.push(call.callSiteKey);
      if (fails) throw new TypedDomainError("PROVIDER_CALL_FAILED", "vendor unreachable");
      return { rawArtifactRef: "fresh", ledgerEntryRef: "fresh", content: "{}", provider: "openai-compatible-http", model: "vendor/model-1",
        maker: "vendor", modelVersion: "vendor/model-1" };
    }
  };
  return { sent, inner };
}

describe("the calls an earlier copy paid for and could not keep (callCreditsOf)", () => {
  it("one per call at a site and member that charged anything: answered calls and the unanswered tail alike; nothing for free attempts", () => {
    const credits = callCreditsOf([
      attempt({ callSiteKey: "JUDGE", outcome: "FAILED", promptFingerprint: "a", attemptId: "j1" }),
      attempt({ callSiteKey: "JUDGE", outcome: "OK", promptFingerprint: "a", attemptId: "j2", artifact: artifact("{}", 2) }),
      attempt({ callSiteKey: "REVIEW", outcome: "TIMED_OUT", promptFingerprint: "r", attemptId: "r1", charged: false }),
      attempt({ callSiteKey: "PANEL", outcome: "FAILED", promptFingerprint: "p", attemptId: "p1" }),
      attempt({ callSiteKey: "PANEL", outcome: "FAILED", promptFingerprint: "p", attemptId: "p2" })
    ]);
    expect(credits.map((credit) => [credit.callSiteKey, credit.answered, credit.attemptIds])).toEqual([
      ["JUDGE", true, ["j1", "j2"]], ["PANEL", false, ["p1", "p2"]]
    ]);
  });
});

describe("the replaying gateway hands the earlier charge to the site when it buys a call again", () => {
  it("a call answered before and handed back from the record costs nothing more, and its charge stays the person's (one purchase)", async () => {
    const book = bookOf([attempt({ callSiteKey: "JUDGE", outcome: "OK", promptFingerprint: fp("q"), attemptId: "j1", artifact: artifact("{}") })]);
    expect(book.redoCredits).toBe(1);
    const { sent, inner } = vendor();
    const waived: unknown[] = [];
    const gateway = replayingGateway(book, inner, () => undefined, false, async (_runId, ids) => { waived.push(ids); });
    expect((await gateway.call(request("JUDGE", "q"))).rawArtifactRef).not.toBe("fresh");
    expect(book.redoCredits).toBe(0);
    // A new call at the same site later is the person's own: nothing of the replayed one is handed to the site.
    await gateway.call(request("JUDGE", "another question"));
    expect(sent).toEqual(["JUDGE"]);
    expect(waived).toEqual([]);
  });

  it("a call the stopped copy was charged for but never got answered: bought again, and the stopped copy's charges are the site's", async () => {
    const book = bookOf([attempt({ callSiteKey: "PANEL", outcome: "FAILED", promptFingerprint: "p", attemptId: "p1" })]);
    expect(book.pending).toBe(0);
    expect(book.redoCredits).toBe(1);
    const { sent, inner } = vendor();
    const waived: unknown[] = [];
    const gateway = replayingGateway(book, inner, () => undefined, false, async (runId, ids) => { waived.push([runId, ids]); });
    await gateway.call(request("PANEL", "the panel's question"));
    expect(sent).toEqual(["PANEL"]);
    expect(waived).toEqual([[RUN, ["p1"]]]);
    // Once: the next call at the site is the person's own new call.
    await gateway.call(request("PANEL", "the panel's question"));
    expect(waived).toHaveLength(1);
    expect(book.redoCredits).toBe(0);
  });

  it("a call answered before whose answer cannot be handed back (another question now): the earlier answer's charge is the site's", async () => {
    const book = bookOf([attempt({ callSiteKey: "JUDGE", outcome: "OK", promptFingerprint: "not-this-prompt", attemptId: "j1",
      artifact: artifact("{}") })]);
    const { inner } = vendor();
    const waived: unknown[] = [];
    await replayingGateway(book, inner, () => undefined, false, async (_runId, ids) => { waived.push(ids); }).call(request("JUDGE", "q"));
    expect(waived).toEqual([["j1"]]);
  });

  it("nothing is the site's when the earlier attempts cost nothing, at another site, or when the new call fails (kept for the next copy)", async () => {
    const free = bookOf([attempt({ callSiteKey: "PANEL", outcome: "FAILED", promptFingerprint: "p", attemptId: "p1", charged: false })]);
    expect(free.redoCredits).toBe(0);
    const book = bookOf([attempt({ callSiteKey: "PANEL", outcome: "FAILED", promptFingerprint: "p", attemptId: "p1" })]);
    const waived: unknown[] = [];
    const waive = async (_runId: string, ids: readonly string[]) => { waived.push(ids); };
    await replayingGateway(book, vendor().inner, () => undefined, false, waive).call(request("REVIEW", "q"));
    await expect(replayingGateway(book, vendor(true).inner, () => undefined, false, waive).call(request("PANEL", "q")))
      .rejects.toMatchObject({ code: "PROVIDER_CALL_FAILED" });
    expect(waived).toEqual([]);
    expect(book.redoCredits).toBe(1);
    await replayingGateway(book, vendor().inner, () => undefined, false, waive).call(request("PANEL", "q"));
    expect(waived).toEqual([["p1"]]);
  });

  it("a waiver that cannot be written never fails the debate: the call's answer stands, one content-free line", async () => {
    const book = bookOf([attempt({ callSiteKey: "PANEL", outcome: "FAILED", promptFingerprint: "p", attemptId: "p1" })]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const answered = await replayingGateway(book, vendor().inner, () => undefined, false,
        async () => { throw Object.assign(new Error("db down"), { code: "57P01" }); }).call(request("PANEL", "q"));
      expect(answered.rawArtifactRef).toBe("fresh");
      // The person would pay both: a team alarm of its own kind, with codes and ids only.
      expect(warn).toHaveBeenCalledWith(JSON.stringify({ kind: "DEBATEAI_TEAM_ALARM", alarm: "CALL_WAIVER_NOT_WRITTEN", code: "57P01", runId: RUN,
        subjectItemId: "item", callSiteKey: "PANEL", attempts: 1 }));
    } finally {
      warn.mockRestore();
    }
  });

  // Independent review (wave 16): the owner's own case, a provider out and its one retry out too. The stopped copies' member at a seat was
  // charged and never answered; on the copy that continues it fails again and the seat's runner-up answers the call. That call is answered
  // now, so every stopped copy's charged attempt at it, at either seat and by any member, is the site's; the person pays this copy's own
  // attempts, what an unbroken debate whose member failed and whose runner-up answered would cost.
  it("a call the stopped copies' member never answered, answered now by the seat's runner-up: every earlier failed charge at it is the site's", async () => {
    const MAIN = "JUDGE:attack:root0:r1:p0:seat:main";
    const RUNNER_UP = "JUDGE:attack:root0:r1:p0:seat:runnerUp";
    const book = bookOf([
      attempt({ callSiteKey: MAIN, outcome: "FAILED", promptFingerprint: "a", attemptId: "x1" }),
      attempt({ callSiteKey: RUNNER_UP, actorRef: "preview:backup", outcome: "FAILED", promptFingerprint: "a", attemptId: "y1" }),
      attempt({ callSiteKey: MAIN, outcome: "FAILED", promptFingerprint: "a", attemptId: "x2" })
    ]);
    const waived: (readonly string[])[] = [];
    const waive = async (_runId: string, ids: readonly string[]) => { waived.push(ids); };
    await expect(replayingGateway(book, vendor(true).inner, () => undefined, false, waive).call(request(MAIN, "q")))
      .rejects.toMatchObject({ code: "PROVIDER_CALL_FAILED" });
    expect(waived).toEqual([]);
    await replayingGateway(book, vendor().inner, () => undefined, false, waive).call({ ...request(RUNNER_UP, "q"), providerRef: "preview:backup" });
    expect(waived.map((ids) => [...ids].sort())).toEqual([["x1", "x2", "y1"]]);
    expect(book.redoCredits).toBe(0);
  });

  it("the same with no seat marker (another member at the same site); an answered call of another member is never taken by it", async () => {
    const book = bookOf([
      attempt({ callSiteKey: "PANEL", outcome: "FAILED", promptFingerprint: "p", attemptId: "p1" }),
      attempt({ callSiteKey: "JUDGE:attack:root1:r1:p0:seat:main", outcome: "OK", promptFingerprint: "not-this-prompt", attemptId: "j1",
        artifact: artifact("{}") })
    ]);
    const waived: (readonly string[])[] = [];
    const waive = async (_runId: string, ids: readonly string[]) => { waived.push(ids); };
    const gateway = replayingGateway(book, vendor().inner, () => undefined, false, waive);
    await gateway.call({ ...request("PANEL", "q"), providerRef: "preview:backup" });
    await gateway.call({ ...request("JUDGE:attack:root1:r1:p0:seat:runnerUp", "q"), providerRef: "preview:backup" });
    expect(waived).toEqual([["p1"]]);
    expect(book.redoCredits).toBe(1);
  });

  it("without the waiver port the gateway is today's: a free first claim is never wrapped", async () => {
    const book = bookOf([attempt({ callSiteKey: "PANEL", outcome: "FAILED", promptFingerprint: "p", attemptId: "p1" })]);
    const { sent, inner } = vendor();
    await replayingGateway(book, inner).call(request("PANEL", "q"));
    expect(sent).toEqual(["PANEL"]);
    expect(book.redoCredits).toBe(1);
  });
});

// ── Repairs of stage 1, Task 15: what is asked anew is charged once, its checks included ───────────────────────────────────────────

describe("what an answer bought again stands in the place of is the site's too", () => {
  const [ANA_AI, BEN_AI, CAZ_AI, DAN_AI] = ["preview:a", "preview:b", "preview:c", "preview:d"] as const;
  /** An earlier copy's answered call: its charge is named after it (`id`), its words are `text`, its reply `reply-<id>`. */
  const paid = (id: string, callSiteKey: string, actorRef: string, text = "old words", over: Partial<RecordedAttempt> = {}): RecordedAttempt =>
    attempt({ callSiteKey, actorRef, outcome: "OK", promptFingerprint: fp(text), attemptId: id, rawArtifactRef: `reply-${id}`, artifact: artifact("{}"), ...over });
  /** One later copy over that record; `points`: the points saved from a reply. */
  function copyOver(record: readonly RecordedAttempt[], points: Readonly<Record<string, string>> = {}, failedTriesStay = false) {
    const book = createReplayBook({ calls: recordedCalls(record), credits: callCreditsOf(record),
      earlierNodes: Object.entries(points).map(([nodeId, provenanceRef]) => ({ nodeId, provenanceRef })) });
    const given: string[] = [];
    const bought: string[] = [];
    const down = new Set<string>();
    const gateway = replayingGateway(book, { call: async (call) => {
      if (down.has(call.providerRef)) throw new TypedDomainError("PROVIDER_CALL_FAILED", "vendor unreachable");
      bought.push(`${call.callSiteKey} ${call.providerRef}`);
      return { rawArtifactRef: `new-${String(bought.length)}`, ledgerEntryRef: "fresh", content: "{}", provider: "openai-compatible-http",
        model: "vendor/model-1", maker: "vendor", modelVersion: "vendor/model-1" };
    } }, () => undefined, false, async (_runId, ids) => { given.push(...ids); }, undefined, failedTriesStay);
    return {
      book, given, bought,
      ask: (callSiteKey: string, providerRef: string, text = "new words") => gateway.call({ ...request(callSiteKey, text), providerRef }),
      failing: async (callSiteKey: string, providerRef: string, text = "new words") => {
        down.add(providerRef);
        await expect(gateway.call({ ...request(callSiteKey, text), providerRef })).rejects.toMatchObject({ code: "PROVIDER_CALL_FAILED" });
        down.delete(providerRef);
      },
      /** The earlier charges the person still pays; each was given back at most once. */
      left: () => {
        expect(new Set(given).size).toBe(given.length);
        return record.flatMap((call) => call.charged === true && !given.includes(call.attemptId!) ? [call.attemptId!] : []);
      }
    };
  }
  const [PLACE, POINT] = ["JUDGE:attack:root0:r1:p0", "aaaaaaaa-0000-4000-8000-000000000001"];
  const pointAndChecks = (over: Partial<RecordedAttempt> = {}): readonly RecordedAttempt[] => [
    paid("point", `${PLACE}:seat:main`, ANA_AI, "old words", over), paid("grade-b", `PANEL:${PLACE}:${BEN_AI}`, BEN_AI), paid("grade-c", `PANEL:${PLACE}:${CAZ_AI}:seat:main`, CAZ_AI),
    paid("review", `JUDGE:review:${POINT}`, BEN_AI), attempt({ callSiteKey: `JUDGE:review:${POINT}`, actorRef: CAZ_AI, outcome: "FAILED", promptFingerprint: "r", attemptId: "review-cut" }),
    paid("catch-up", `JUDGE:review:catch-up:visit-1:${POINT.toUpperCase()}`, CAZ_AI)];
  const saved = { [POINT]: "reply-point" };

  it("the same AI argues the point anew: the old point's check and grades are the site's", async () => {
    const copy = copyOver(pointAndChecks(), saved);
    await copy.ask(`${PLACE}:seat:main`, ANA_AI);
    expect(copy.left()).toEqual([]);
  });

  it("the debate's first position argued anew, by the same AI or another: its old grades, asked at PANEL:root, are the site's too", async () => {
    for (const asker of [ANA_AI, DAN_AI]) {
      const copy = copyOver([paid("point", "JUDGE:seat:main", ANA_AI), paid("grade-b", `PANEL:root:${BEN_AI}`, BEN_AI), paid("review", `JUDGE:review:${POINT}`, CAZ_AI),
        paid("second-position", `PANEL:JUDGE:root:secondary:${BEN_AI}`, BEN_AI)], saved);
      await copy.ask("JUDGE:seat:main", asker);
      expect(copy.left()).toEqual(["second-position"]);
    }
  });

  it("another AI argues it, the first one away: the first one's call, check and grades are the site's", async () => {
    const copy = copyOver([...pointAndChecks(), paid("other-review", "JUDGE:review:another-point", BEN_AI), paid("other-grade", `PANEL:${PLACE}1:${BEN_AI}`, BEN_AI)], saved);
    await copy.ask(`${PLACE}:seat:runnerUp`, DAN_AI);
    expect(copy.left()).toEqual(["other-review", "other-grade"]);
  });

  it("the old reply had been put in order first: the same, and that call too", async () => {
    // The first reply's form was broken; a second call copied it into its form, and the point names the first.
    const [, ...checks] = pointAndChecks();
    for (const asker of [ANA_AI, DAN_AI]) {
      const copy = copyOver([attempt({ callSiteKey: PLACE, actorRef: ANA_AI, outcome: "INVALID", promptFingerprint: fp("old words"), attemptId: "point", rawArtifactRef: "REPLY-point",
        artifact: artifact("broken") }), paid("in-order", `REPAIR:STRUCTURE:${PLACE}`, "preview:repairer"), ...checks,
      paid("review-in-order", `REPAIR:STRUCTURE:JUDGE:review:${POINT}`, "preview:repairer")], saved);
      await copy.ask(PLACE, asker);
      expect(copy.left()).toEqual([]);
    }
  });

  it("the copy stops after the new point and before its check: the next copy reads the point back, and its one check is the person's", async () => {
    const second = copyOver(pointAndChecks(), saved);
    await second.ask(`${PLACE}:seat:main`, ANA_AI);
    expect(second.left()).toEqual([]);
    // What the site took is not open any more; the new point is on record, its check is not.
    const third = copyOver([...pointAndChecks().map((call) => ({ ...call, charged: false })), paid("new-point", `${PLACE}:seat:main`, ANA_AI, "new words")],
      { ...saved, "bbbbbbbb-0000-4000-8000-000000000001": "reply-new-point" });
    await third.ask(`${PLACE}:seat:main`, ANA_AI);
    third.book.adopt("cccccccc-0000-4000-8000-000000000001", "reply-new-point");
    await third.ask("JUDGE:review:bbbbbbbb-0000-4000-8000-000000000001", BEN_AI);
    expect([third.bought, third.given, third.left()]).toEqual([[`JUDGE:review:bbbbbbbb-0000-4000-8000-000000000001 ${BEN_AI}`], [], ["new-point"]]);
  });

  // The four answers named by their place, each in the three ways it can be asked anew: the charges left equal those of a debate that never stopped.
  describe.each([
    ["a path's answer", "PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:WRITER:1:1"],
    ["a path's check", "PATH_OUTCOME:CHECKER:1:1", "PATH_OUTCOME:CHECKER:1:1:BACKUP"],
    ["a point's investigation", "VERDICT:investigate:1:seat:main", "VERDICT:investigate:1:seat:runnerUp"],
    ["a gap question", "MAP:gap-paths:1", "MAP:gap-paths:1"]
  ])("%s, asked anew under other words", (name, first, backup) => {
    const old = [paid("old", first, ANA_AI), paid("next-place", first.replace("1", "2"), ANA_AI)];

    it("the same AI answers: the old charge is the site's", async () => {
      const copy = copyOver(old);
      await copy.ask(first, ANA_AI);
      expect([copy.bought.length, copy.left()]).toEqual([1, ["next-place"]]);
    });

    it(`${name}: the first AI is away and not asked, another answers: the first one's call is the site's`, async () => {
      const copy = copyOver(old);
      await copy.ask(backup, DAN_AI);
      expect([copy.bought.length, copy.left()]).toEqual([1, ["next-place"]]);
    });

    it("the first AI is asked again and gives nothing, another answers: the old charge is the site's, and nothing is taken before", async () => {
      const copy = copyOver(old);
      await copy.failing(first, ANA_AI);
      expect(copy.given).toEqual([]);
      await copy.ask(backup, DAN_AI);
      expect([copy.bought.length, copy.left()]).toEqual([1, ["next-place"]]);
    });

    it("handed back for the same words it stays the person's", async () => {
      const copy = copyOver(old);
      await copy.ask(first, ANA_AI, "old words");
      expect([copy.bought, copy.given]).toEqual([[], []]);
    });

    it("over three copies each charge is given back once", async () => {
      const second = copyOver([paid("one", first, ANA_AI)]);
      await second.ask(backup, DAN_AI);
      const third = copyOver([paid("one", first, ANA_AI, "old words", { charged: false }), paid("two", backup, DAN_AI, "second words")]);
      await third.ask(first, ANA_AI);
      expect([second.given, third.given, third.left()]).toEqual([["one"], ["two"], []]);
    });
  });

  describe("a path's grouped grades", () => {
    const GROUP = "PANEL:path:b1:r1";
    const graded = [ANA_AI, BEN_AI, CAZ_AI].map((ref, at) => paid(`grades-${"abc"[at]!}`, `${GROUP}:${ref}`, ref));
    const elsewhere = [paid("round-2", `PANEL:path:b1:r2:${CAZ_AI}`, CAZ_AI), paid("path-2", `PANEL:path:b2:r1:${CAZ_AI}`, CAZ_AI)];

    it("the points read differently and the same three grade them: three charges, as in a debate that never stopped", async () => {
      const copy = copyOver([...graded, ...elsewhere]);
      for (const ref of [ANA_AI, BEN_AI, CAZ_AI]) await copy.ask(`${GROUP}:${ref}`, ref);
      expect([copy.bought.length, copy.left()]).toEqual([3, ["round-2", "path-2"]]);
    });

    it("the points read differently, one AI is away and another stands in: the older grades of the whole group are the site's, whoever gave them", async () => {
      const copy = copyOver([...graded, ...elsewhere]);
      for (const ref of [ANA_AI, BEN_AI, DAN_AI]) await copy.ask(`${GROUP}:${ref}`, ref);
      expect([copy.bought.length, copy.left()]).toEqual([3, ["round-2", "path-2"]]);
    });

    it("the points read differently, one AI is asked again and gives nothing: nothing is taken for it alone, all of it once another grades them", async () => {
      const copy = copyOver(graded);
      await copy.failing(`${GROUP}:${CAZ_AI}`, CAZ_AI);
      expect(copy.given).toEqual([]);
      for (const ref of [ANA_AI, BEN_AI, DAN_AI]) await copy.ask(`${GROUP}:${ref}`, ref);
      expect([copy.bought.length, copy.left()]).toEqual([3, []]);
    });

    it("the same points: what was handed back and an absent AI's grades stay the person's, also when another grades beside them", async () => {
      const copy = copyOver(graded);
      for (const ref of [ANA_AI, BEN_AI]) await copy.ask(`${GROUP}:${ref}`, ref, "old words");
      await copy.ask(`${GROUP}:${DAN_AI}`, DAN_AI, "old words");
      expect([copy.bought, copy.given]).toEqual([[`${GROUP}:${DAN_AI} ${DAN_AI}`], []]);
    });

    it("a grouped grading and its parts, asked again as one group: all parts are the site's", async () => {
      const copy = copyOver([...[1, 2, 3].map((part) => paid(`part-${String(part)}`, `${GROUP}:${ANA_AI}:part${String(part)}`, ANA_AI, `words ${String(part)}`)),
        paid("other-ai", `${GROUP}:${BEN_AI}:part1`, BEN_AI, "words 1")]);
      await copy.ask(`${GROUP}:${ANA_AI}`, ANA_AI);
      expect([copy.bought.length, copy.left()]).toEqual([1, []]);
    });
  });

  it("grades recorded in three parts and asked in two now: the third part's charge is the site's too, also when that AI is away", async () => {
    const GROUP = "PANEL:path:b1:r1";
    const parts = (ref: string) => [1, 2, 3].map((part) => paid(`${ref}-${String(part)}`, `${GROUP}:${ref}:part${String(part)}`, ref, `three parts ${String(part)}`));
    const copy = copyOver([...parts(ANA_AI), ...parts(BEN_AI), paid("round-2", `PANEL:path:b1:r2:${ANA_AI}:part3`, ANA_AI)]);
    for (const ref of [ANA_AI, DAN_AI]) for (const part of [1, 2]) await copy.ask(`${GROUP}:${ref}:part${String(part)}`, ref, `two parts ${String(part)}`);
    expect([copy.bought.length, copy.left()]).toEqual([4, ["round-2"]]);
  });

  // Review of Task 15, Important 1: what was given back is not received as well.
  it.each([["under one name", () => ""], ["under a name for each part", (part: number) => `:part${String(part)}`]])(
    "three parts of grades %s, only the first with other points: each part the person receives is paid once, and none is given back and received too", async (_name, ending) => {
      const GROUP = "PANEL:path:b1:r1";
      const record = [ANA_AI, BEN_AI].flatMap((ref) => [1, 2, 3].map((part) => paid(`${ref}-${String(part)}`, `${GROUP}:${ref}${ending(part)}`, ref, `part ${String(part)}`)));
      const copy = copyOver(record);
      const received: string[] = [];
      for (const ref of [ANA_AI, BEN_AI]) for (const part of [1, 2, 3]) {
        received.push((await copy.ask(`${GROUP}:${ref}${ending(part)}`, ref, part === 1 ? "other points" : `part ${String(part)}`)).rawArtifactRef);
      }
      expect(copy.given.filter((id) => received.includes(`reply-${id}`))).toEqual([]);
      expect(copy.bought.length + copy.left().length).toBe(6);
    });

  it("a lost point argued anew in the same words: its old single grade is not given back and received too", async () => {
    const copy = copyOver([paid("point", PLACE, ANA_AI), paid("grade", `PANEL:${PLACE}:${BEN_AI}`, BEN_AI)], saved);
    await copy.ask(PLACE, ANA_AI);
    const grade = await copy.ask(`PANEL:${PLACE}:${BEN_AI}`, BEN_AI, "old words");
    expect([grade.rawArtifactRef, copy.bought.length, copy.left()]).toEqual(["new-2", 2, []]);
  });

  it("a path's writer is asked again and gives nothing, a backup answers: the old writing is the site's; the same for a checker", async () => {
    // A main answer's writer and a rewrite's checker, whose names are not among the four above. At a check's place one AI answers at a time.
    for (const [first, backup, stays] of [["COMPOSER:SYNTHESIZER:INITIAL:1", "COMPOSER:SYNTHESIZER:INITIAL:1", ["not-asked"]],
      ["PATH_REWRITE:CHECKER:1", "PATH_REWRITE:CHECKER:1:BACKUP", []]] as const) {
      const copy = copyOver([paid("old", first, ANA_AI), paid("not-asked", first, CAZ_AI)]);
      await copy.failing(first, ANA_AI);
      expect(copy.given).toEqual([]);
      await copy.ask(backup, DAN_AI);
      expect(copy.left()).toEqual(stays);
    }
  });

  it("a path's answer written anew takes the path's older check with it, never another path's", async () => {
    const copy = copyOver([paid("write", "PATH_OUTCOME:WRITER:1:1", ANA_AI), paid("check", "PATH_OUTCOME:CHECKER:1:1", BEN_AI), paid("again", "PATH_OUTCOME:WRITER:1:2", ANA_AI),
      paid("again-check", "PATH_OUTCOME:CHECKER:1:2:BACKUP", CAZ_AI), paid("path-11", "PATH_OUTCOME:CHECKER:11:1", BEN_AI)]);
    await copy.ask("PATH_OUTCOME:WRITER:1:1", DAN_AI);
    expect(copy.left()).toEqual(["path-11"]);
  });

  it("where failed tries stay (a dig's path level): an answered call bought again is the site's, a try that got no answer the person's", async () => {
    const record = [paid("write", "PATH_CLIMB:WRITER:1", ANA_AI), attempt({ callSiteKey: "PATH_CLIMB:CHECKER:1", actorRef: BEN_AI, outcome: "INVALID", promptFingerprint: "c", attemptId: "check-cut" }),
      attempt({ callSiteKey: "PATH_CLIMB:CHECKER:1:BACKUP", actorRef: CAZ_AI, outcome: "INVALID", promptFingerprint: "c", attemptId: "backup-cut" })];
    for (const [stay, left] of [[true, ["check-cut", "backup-cut"]], [false, []]] as const) {
      const copy = copyOver(record, {}, stay);
      await copy.ask("PATH_CLIMB:WRITER:1", ANA_AI);
      await copy.failing("PATH_CLIMB:CHECKER:1", BEN_AI);
      await copy.ask("PATH_CLIMB:CHECKER:1:BACKUP", CAZ_AI);
      expect(copy.left()).toEqual(left);
    }
  });

  it("where failed tries stay, an answer a second AI put in order is an answered call: its writing goes to the site with it, no other failed try", async () => {
    const [WRITE, text] = ["PATH_CLIMB:WRITER:1", JSON.stringify({ note: "kept" })];
    const failed = (attemptId: string, reply: string | null, place = 1) => attempt({ callSiteKey: WRITE, actorRef: ANA_AI, outcome: "INVALID", promptFingerprint: fp("old words"),
      attemptId, artifact: reply === null ? null : artifact(reply, place) });
    const inOrder = (over: Partial<RecordedAttempt> = {}) => paid("in-order", `REPAIR:STRUCTURE:${WRITE}`, "preview:repairer", "repair", { copiedReply: text, artifact: artifact(text), ...over });
    for (const [record, left] of [
      [[failed("broken", text), inOrder()], []],
      // An earlier send that got no answer, and one after it: neither was put in order.
      [[failed("cut", null), failed("broken", text), inOrder(), failed("cut-later", null)], ["cut", "cut-later"]],
      // The copied text is the first reply with a short follow-up's answer merged in: both were put in order.
      [[failed("first", "{}"), failed("follow-up", "{\"a\":1}", 2), inOrder()], []],
      // The putting in order got no answer: a failed try like any other.
      [[failed("broken", text), inOrder({ outcome: "INVALID" })], ["broken", "in-order"]]
    ] as const) {
      const copy = copyOver(record, {}, true);
      await copy.ask(WRITE, ANA_AI);
      expect(copy.left()).toEqual(left);
      expect(copy.bought).toEqual([`${WRITE} ${ANA_AI}`]);
    }
  });

  it("a deeper point whose place is not asked again stays charged; nothing is taken at the end", async () => {
    const DEEPER = "dddddddd-0000-4000-8000-000000000001";
    const copy = copyOver([...pointAndChecks(), paid("deeper", "JUDGE:attack:root0:r2:p0", CAZ_AI), paid("deeper-review", `JUDGE:review:${DEEPER}`, ANA_AI)], { ...saved, [DEEPER]: "reply-deeper" });
    await copy.ask(`${PLACE}:seat:main`, ANA_AI);
    copy.book.close();
    expect(copy.left()).toEqual(["deeper", "deeper-review"]);
  });

  it("two answered calls at one place that were both handed back stay charged", async () => {
    const copy = copyOver([paid("one", PLACE, ANA_AI, "words 1"), paid("two", PLACE, BEN_AI, "words 2"), paid("three", `REPAIR:STRUCTURE:${PLACE}`, "preview:repairer")], saved);
    await copy.ask(PLACE, ANA_AI, "words 1");
    await copy.ask(PLACE, BEN_AI, "words 2");
    expect([copy.bought, copy.given]).toEqual([[], []]);
  });

  it("a point this copy took over is never read as lost", async () => {
    const copy = copyOver(pointAndChecks(), saved);
    copy.book.adopt("eeeeeeee-0000-4000-8000-000000000001", "reply-point");
    await copy.ask(`${PLACE}:seat:runnerUp`, DAN_AI);
    expect(copy.given).toEqual([]);
  });

  it("an answer handed back with the call that put it in order: that call stays the person's too", async () => {
    const copied = JSON.stringify({ note: "kept" });
    const record = [attempt({ callSiteKey: "WEB:plan", actorRef: ANA_AI, outcome: "INVALID", promptFingerprint: fp("old words"), attemptId: "broken", rawArtifactRef: "reply-broken",
      artifact: artifact(copied) }), paid("in-order", "REPAIR:STRUCTURE:WEB:plan", "preview:repairer", "repair", { copiedReply: copied, artifact: artifact(copied) })];
    const book = createReplayBook({ calls: recordedCalls(record), credits: callCreditsOf(record), earlierNodes: [] });
    const replay = book.take({ callSiteKey: "WEB:plan", providerRef: ANA_AI, fingerprint: fp("old words") });
    expect([replay?.copy?.attemptId, book.redoCredits]).toEqual(["in-order", 2]);
    book.settleReplay!(replay!);
    expect([book.redoCredits, book.takeRedo!({ callSiteKey: "WEB:plan", providerRef: ANA_AI }, null)]).toEqual([0, null]);
  });

  // Every answer that is written and then checked: one check is the person's, whoever gives it, under one release too.
  describe.each([
    ["the ordinary main answer", "COMPOSER:SYNTHESIZER:INITIAL:1", "POST_COMPOSE_R9:EVALUATOR:1", "report.answer-check.v6"],
    ["an end game", "COMPOSER:SYNTHESIZER:INITIAL:1", "POST_COMPOSE_R9:EVALUATOR:1", "end-game.check.v1"],
    ["the answer after a dig", "ANSWER_UPDATE:ANSWER:1", "ANSWER_UPDATE:ANSWER_CHECK:1", "report.answer-check.v6"],
    ["a rewrite of a path", "PATH_REWRITE:WRITER:1", "PATH_REWRITE:CHECKER:1", "path-rewrite.check.v1"]
  ])("the first check of %s", (_name, WRITE, CHECK, contractId) => {
    /** The seal every request here is asked under: the same release. */
    const sealed = { contractId, contractHash: "contract" };
    const next = CHECK.replace(/1$/u, "2");
    const write = paid("write", WRITE, ANA_AI, "old words", { ...sealed, contractId: contractId.replace("check", "write") });

    it("the same release writes the answer anew, the old one's checker is away and a backup checks it: the person pays one writing and one check", async () => {
      const copy = copyOver([write, paid("check", CHECK, BEN_AI, "old words", sealed)]);
      await copy.ask(WRITE, ANA_AI);
      await copy.ask(`${CHECK}:BACKUP`, CAZ_AI);
      expect([copy.bought.length, copy.left()]).toEqual([2, []]);
    });

    it("a backup had checked the answer, the copy ended before the repair, and now the planned checker is back and is asked too: the backup's check is the site's", async () => {
      const copy = copyOver([write, paid("backup-check", `${CHECK}:BACKUP`, CAZ_AI, "old words", sealed), paid("next-round", next, BEN_AI, "round 2", sealed)]);
      await copy.ask(WRITE, ANA_AI, "old words");
      await copy.failing(CHECK, BEN_AI);
      expect(copy.given, "nothing while nobody answers").toEqual([]);
      await copy.ask(CHECK, BEN_AI);
      await copy.ask(next, BEN_AI, "round 2");
      expect([copy.bought.length, copy.left()]).toEqual([1, ["write", "next-round"]]);
    });

    it("a check handed back stays the person's", async () => {
      const copy = copyOver([write, paid("backup-check", `${CHECK}:BACKUP`, CAZ_AI, "old words", sealed)]);
      await copy.ask(WRITE, ANA_AI, "old words");
      await copy.ask(`${CHECK}:BACKUP`, CAZ_AI, "old words");
      expect([copy.bought, copy.given]).toEqual([[], []]);
    });
  });

  describe("the final answer", () => {
    const [WRITE, REPAIR, CHECK, CHECK_AGAIN] = ["COMPOSER:SYNTHESIZER:INITIAL:1", "COMPOSER:SYNTHESIZER:RETRY:2", "POST_COMPOSE_R9:EVALUATOR:1", "POST_COMPOSE_R9:EVALUATOR:2"] as const;
    const of = (contractId: string) => ({ contractId, contractHash: "contract:another-release" });
    const write = paid("write", WRITE, ANA_AI, "old words", of("end-game.write.v1"));
    const check = paid("check", CHECK, BEN_AI, "old words", of("end-game.check.v1"));
    const attacks = [CAZ_AI, DAN_AI].map((ref, at) => paid(`attack-${String(at + 1)}`, `ENDGAME:ATTACK:${String(at + 1)}`, ref, "old words", of("end-game.attack.v1")));

    it("the final answer is written again by another AI, the first writer away: the old writing, check and attacks are the site's", async () => {
      const copy = copyOver([write, check, ...attacks, attempt({ callSiteKey: "ENDGAME:ATTACK:3", actorRef: CAZ_AI, outcome: "FAILED", promptFingerprint: "x", attemptId: "cut", contractId: "end-game.attack.v1" }),
        paid("ordinary", CHECK_AGAIN, BEN_AI, "old words", of("report.answer-check.v6"))]);
      await copy.ask("COMPOSER:SYNTHESIZER:RETRY:3", DAN_AI);
      expect(copy.left()).toEqual(["ordinary"]);
    });

    it("the old final answer had a repair and a second check, the new one needs neither: those two are the site's as well", async () => {
      const copy = copyOver([write, check, paid("repair", REPAIR, ANA_AI, "old words", of("end-game.repair.v1")), paid("in-order", `REPAIR:STRUCTURE:${REPAIR}`, "preview:repairer"),
        paid("check-again", CHECK_AGAIN, BEN_AI, "old words", of("end-game.check.v1"))]);
      await copy.ask(WRITE, ANA_AI);
      await copy.ask(CHECK, BEN_AI);
      expect([copy.bought.length, copy.left()]).toEqual([2, []]);
    });

    it("the same after a dig", async () => {
      const copy = copyOver([paid("write", "ANSWER_UPDATE:ANSWER:1", ANA_AI, "old words", of("end-game.write.after-dig.v1")), paid("check", "ANSWER_UPDATE:ANSWER_CHECK:1", BEN_AI, "old words", of("end-game.check.v1"))]);
      await copy.ask("ANSWER_UPDATE:ANSWER:3", DAN_AI);
      expect(copy.left()).toEqual([]);
    });

    it("nobody could write the new answer: nothing is taken yet", async () => {
      const copy = copyOver([write, check, ...attacks]);
      for (const ref of [ANA_AI, DAN_AI]) await copy.failing(WRITE, ref);
      expect([copy.given, copy.book.redoCredits]).toEqual([[], 4]);
    });
  });

  // Task 21, second half: once this copy stored the paths' gap round, what earlier copies were charged for its questions and is still open is the site's.
  describe("the questions for the paths' gaps, once the round is stored", () => {
    const [ONE, TWO] = ["MAP:gap-paths:1", "MAP:gap-paths:2"] as const;
    const isGapPlace = (place: string): boolean => place.startsWith("MAP:gap-paths:");
    const storedRound = async (copy: ReturnType<typeof copyOver>) => await waiveOpenAt(copy.book, { runId: RUN, subjectItemId: "item" }, isGapPlace,
      async (_runId, ids) => { copy.given.push(...ids); });

    it("the AI of a cut-off gap question is away when the debate goes on: its old charge is the site's", async () => {
      const cut = attempt({ callSiteKey: ONE, actorRef: ANA_AI, outcome: "INVALID", promptFingerprint: fp("old words"), attemptId: "cut" });
      const copy = copyOver([cut, paid("another-step", "JUDGE", ANA_AI)]);
      // Nobody answers now: the round is stored without its points.
      await copy.failing(ONE, DAN_AI);
      expect(copy.given, "nothing before the round is stored").toEqual([]);
      await storedRound(copy);
      expect(copy.left()).toEqual(["another-step"]);
      await storedRound(copy);
      expect(copy.given).toEqual(["cut"]);
    });

    it("question 1 was answered, its AI is away when the debate goes on and another answers it: the first answer's charge is the site's", async () => {
      const copy = copyOver([paid("first", ONE, ANA_AI), paid("in-order", `REPAIR:STRUCTURE:${ONE}`, "preview:repairer")]);
      await copy.ask(ONE, DAN_AI);
      await copy.ask(TWO, ANA_AI);
      await storedRound(copy);
      expect([copy.bought.length, copy.left()]).toEqual([2, []]);
    });

    it("answered before and nobody answers it now: that answer is in no round, so its charge is the site's", async () => {
      const copy = copyOver([paid("first", ONE, ANA_AI)]);
      await copy.failing(ONE, DAN_AI);
      await storedRound(copy);
      expect(copy.left()).toEqual([]);
    });

    it("a question handed back stays the person's, with the call that put its answer in order", async () => {
      const copied = JSON.stringify({ points: [] });
      const copy = copyOver([attempt({ callSiteKey: ONE, actorRef: ANA_AI, outcome: "INVALID", promptFingerprint: fp("old words"), attemptId: "broken", artifact: artifact(copied) }),
        paid("in-order", `REPAIR:STRUCTURE:${ONE}`, "preview:repairer", "repair", { copiedReply: copied, artifact: artifact(copied) })]);
      copy.book.settleReplay!(copy.book.take({ callSiteKey: ONE, providerRef: ANA_AI, fingerprint: fp("old words") })!);
      await copy.ask(TWO, BEN_AI);
      await storedRound(copy);
      expect(copy.given).toEqual([]);
    });

    it("a give-back that cannot be written never fails the debate: a team alarm", async () => {
      const copy = copyOver([paid("first", ONE, ANA_AI)]);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      try {
        await waiveOpenAt(copy.book, { runId: RUN, subjectItemId: "item" }, isGapPlace, async () => { throw Object.assign(new Error("db down"), { code: "57P01" }); });
        expect(warn).toHaveBeenCalledWith(JSON.stringify({ kind: "DEBATEAI_TEAM_ALARM", alarm: "CALL_WAIVER_NOT_WRITTEN", code: "57P01", runId: RUN, subjectItemId: "item", attempts: 1 }));
      } finally {
        warn.mockRestore();
      }
    });
  });

  it("the place of a call: without its seat, its backup ending, its repair and, for grades, its part and its AI", () => {
    for (const [key, ref, place] of [
      [`${PLACE}:seat:runnerUp`, ANA_AI, PLACE], [`REPAIR:STRUCTURE:${PLACE}:seat:main`, "preview:repairer", PLACE], ["PATH_OUTCOME:CHECKER:1:2:BACKUP", ANA_AI, "PATH_OUTCOME:CHECKER:1:2"],
      [`PANEL:path:b1:r1:${ANA_AI}:part2`, ANA_AI, "PANEL:path:b1:r1"], [`PANEL:${PLACE}:${ANA_AI}:seat:main`, ANA_AI, `PANEL:${PLACE}`], [`PANEL:${PLACE}:${ANA_AI}`, BEN_AI, `PANEL:${PLACE}:${ANA_AI}`],
      ["JUDGE", ANA_AI, "JUDGE"], [`PANEL:root:${ANA_AI}`, ANA_AI, "PANEL:JUDGE"]
    ] as const) expect(placeOf(key, ref)).toBe(place);
  });
});

// ── A web reader's call made again only because our passage sweep took its saved reply: the site's, not the person's ────────────────

describe("a call whose saved reply our passage sweep took is made again at the site's cost (0253's Continue)", () => {
  // The reader's answer is on record by its saved reply's name; the sweep took the reply, so the record cannot hand it back.
  const wipedAnswer = (callSiteKey: string, attemptId: string, extra: Partial<RecordedAttempt> = {}) =>
    attempt({ callSiteKey, outcome: "OK", promptFingerprint: fp("pages"), attemptId, artifact: null, replyWiped: true, ...extra });
  type MadeAgain = readonly [string, string, string, readonly string[]];

  it("the earlier answer stays the person's one purchase; this copy's own attempts at the call are the site's", async () => {
    const book = createReplayBook({ calls: recordedCalls([wipedAnswer("WEB:read1:0:0", "r1")]), earlierNodes: [],
      credits: callCreditsOf([wipedAnswer("WEB:read1:0:0", "r1")]), heldAttemptIds: ["r1", "other-held"] });
    expect(book.redoCredits).toBe(1);
    const { sent, inner } = vendor();
    const waived: (readonly string[])[] = [];
    const madeAgain: MadeAgain[] = [];
    const gateway = replayingGateway(book, inner, () => undefined, false, async (_runId, ids) => { waived.push(ids); },
      async (runId, subject, callSiteKey, held) => { madeAgain.push([runId, subject, callSiteKey, held]); });
    expect((await gateway.call(request("WEB:read1:0:0", "pages"))).rawArtifactRef).toBe("fresh");
    expect(sent).toEqual(["WEB:read1:0:0"]);
    expect(waived).toEqual([]);
    expect(madeAgain).toEqual([[RUN, "item", "WEB:read1:0:0", ["r1", "other-held"]]]);
    expect(book.redoCredits).toBe(0);
    // The same call asked again in this copy (an AI in the place of one that failed) is made again too: the site's as well.
    await gateway.call(request("WEB:read1:0:0", "pages"));
    expect(madeAgain).toHaveLength(2);
  });

  it("the same when another AI answers in the place of the one out now (the seat's runner-up), and when nothing of it was charged", async () => {
    const earlier = [wipedAnswer("WEB:read-top:0:2", "t1", { charged: false })];
    expect(callCreditsOf(earlier).map((credit) => [credit.callSiteKey, credit.wiped, credit.attemptIds])).toEqual([["WEB:read-top:0:2", true, []]]);
    const book = createReplayBook({ calls: recordedCalls(earlier), earlierNodes: [], credits: callCreditsOf(earlier), heldAttemptIds: ["t1"] });
    const madeAgain: MadeAgain[] = [];
    await replayingGateway(book, vendor().inner, () => undefined, false, async () => undefined,
      async (runId, subject, callSiteKey, held) => { madeAgain.push([runId, subject, callSiteKey, held]); })
      .call({ ...request("WEB:read-top:0:2:seat:runnerUp", "pages"), providerRef: "preview:backup" });
    expect(madeAgain).toEqual([[RUN, "item", "WEB:read-top:0:2:seat:runnerUp", ["t1"]]]);
  });

  it("a call made again that fails still has its charged tries waived, and its next ask in this copy is the site's too; a call answered from the record is never touched", async () => {
    const earlier = [wipedAnswer("WEB:pick:0", "p1"),
      attempt({ callSiteKey: "WEB:plan", outcome: "OK", promptFingerprint: fp("plan"), attemptId: "plan1", artifact: artifact("{}") })];
    const book = createReplayBook({ calls: recordedCalls(earlier), earlierNodes: [], credits: callCreditsOf(earlier), heldAttemptIds: ["p1", "plan1"] });
    const madeAgain: string[] = [];
    const waiveMade = async (_runId: string, _subject: string, callSiteKey: string) => { madeAgain.push(callSiteKey); };
    await expect(replayingGateway(book, vendor(true).inner, () => undefined, false, async () => undefined, waiveMade).call(request("WEB:pick:0", "pages")))
      .rejects.toMatchObject({ code: "PROVIDER_CALL_FAILED" });
    expect(madeAgain).toEqual(["WEB:pick:0"]);
    const { sent, inner } = vendor();
    const gateway = replayingGateway(book, inner, () => undefined, false, async () => undefined, waiveMade);
    expect((await gateway.call(request("WEB:plan", "plan"))).rawArtifactRef).not.toBe("fresh");
    await gateway.call(request("WEB:pick:0", "pages"));
    expect(sent).toEqual(["WEB:pick:0"]);
    expect(madeAgain).toEqual(["WEB:pick:0", "WEB:pick:0"]);
  });

  it("a reader-1 batch no earlier copy asked, in a path whose reading the sweep took, is part of reading it again: the site's; another path's is not", async () => {
    const earlier = [wipedAnswer("WEB:read1:0:0", "r1")];
    const book = createReplayBook({ calls: recordedCalls(earlier), earlierNodes: [], credits: callCreditsOf(earlier) });
    const madeAgain: string[] = [];
    const marks: string[] = [];
    const inner: ProviderGateway = { call: async (call) => { if (call.sitePaid === true) marks.push(call.callSiteKey);
      return { rawArtifactRef: "fresh", ledgerEntryRef: "fresh", content: "{}", provider: "openai-compatible-http", model: "vendor/model-1",
        maker: "vendor", modelVersion: "vendor/model-1" }; } };
    const gateway = replayingGateway(book, inner, () => undefined, false, async () => undefined,
      async (_runId, _subject, callSiteKey) => { madeAgain.push(callSiteKey); });
    for (const key of ["WEB:read1:0:0", "WEB:read1:0:1", "WEB:read1:1:0", "WEB:pick:0"]) await gateway.call(request(key, `pages ${key}`));
    expect(madeAgain).toEqual(["WEB:read1:0:0", "WEB:read1:0:1"]);
    expect(marks).toEqual(["WEB:read1:0:0", "WEB:read1:0:1"]);
  });

  it("without the made-again port such a call is bought again as before: the earlier answer's charge goes to the site instead", async () => {
    const earlier = [wipedAnswer("WEB:read1:0:0", "r1")];
    const book = createReplayBook({ calls: recordedCalls(earlier), earlierNodes: [], credits: callCreditsOf(earlier) });
    const waived: (readonly string[])[] = [];
    await replayingGateway(book, vendor().inner, () => undefined, false, async (_runId, ids) => { waived.push(ids); }).call(request("WEB:read1:0:0", "pages"));
    expect(waived).toEqual([["r1"]]);
  });

  it("the call made again goes out marked as the site's, so the runner admits it outside the person's walls; every other call does not", async () => {
    const earlier = [wipedAnswer("WEB:read1:0:0", "r1"),
      attempt({ callSiteKey: "PANEL", outcome: "FAILED", promptFingerprint: "p", attemptId: "p1" })];
    const book = createReplayBook({ calls: recordedCalls(earlier), earlierNodes: [], credits: callCreditsOf(earlier) });
    const marks: Array<readonly [string, boolean]> = [];
    const inner: ProviderGateway = { call: async (call) => { marks.push([call.callSiteKey, call.sitePaid === true]);
      return { rawArtifactRef: "fresh", ledgerEntryRef: "fresh", content: "{}", provider: "openai-compatible-http", model: "vendor/model-1",
        maker: "vendor", modelVersion: "vendor/model-1" }; } };
    const gateway = replayingGateway(book, inner, () => undefined, false, async () => undefined, async () => undefined);
    await gateway.call(request("WEB:read1:0:0", "pages"));
    await gateway.call(request("PANEL", "q"));
    await gateway.call(request("JUDGE", "q"));
    expect(marks).toEqual([["WEB:read1:0:0", true], ["PANEL", false], ["JUDGE", false]]);
  });

  it("the call made again carries the attempts the record held, so the runner leaves the earlier copies' tries out of its call site's allowance; no other call carries them", async () => {
    const earlier = [wipedAnswer("WEB:read-top:0:2", "t1"), wipedAnswer("WEB:read-top:0:2", "t2"),
      attempt({ callSiteKey: "PANEL", outcome: "FAILED", promptFingerprint: "p", attemptId: "p1" })];
    const book = createReplayBook({ calls: recordedCalls(earlier), earlierNodes: [], credits: callCreditsOf(earlier), heldAttemptIds: ["t1", "t2", "p1"] });
    const seen: Array<readonly [string, readonly string[] | undefined]> = [];
    const inner: ProviderGateway = { call: async (call) => { seen.push([call.callSiteKey, call.earlierCopyAttemptIds]);
      return { rawArtifactRef: "fresh", ledgerEntryRef: "fresh", content: "{}", provider: "openai-compatible-http", model: "vendor/model-1",
        maker: "vendor", modelVersion: "vendor/model-1" }; } };
    const gateway = replayingGateway(book, inner, () => undefined, false, async () => undefined, async () => undefined);
    await gateway.call(request("WEB:read-top:0:2", "pages"));
    await gateway.call(request("PANEL", "q"));
    expect(seen).toEqual([["WEB:read-top:0:2", ["t1", "t2", "p1"]], ["PANEL", undefined]]);
  });

  it("a made-again waiver that cannot be written never fails the call: one content-free line", async () => {
    const earlier = [wipedAnswer("WEB:read1:0:0", "r1")];
    const book = createReplayBook({ calls: recordedCalls(earlier), earlierNodes: [], credits: callCreditsOf(earlier) });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const answered = await replayingGateway(book, vendor().inner, () => undefined, false, async () => undefined,
        async () => { throw Object.assign(new Error("db down"), { code: "57P01" }); }).call(request("WEB:read1:0:0", "pages"));
      expect(answered.rawArtifactRef).toBe("fresh");
      expect(warn).toHaveBeenCalledWith(JSON.stringify({ kind: "DEBATEAI_TEAM_ALARM", alarm: "MADE_AGAIN_WAIVER_NOT_WRITTEN", code: "57P01", runId: RUN,
        subjectItemId: "item", callSiteKey: "WEB:read1:0:0" }));
    } finally {
      warn.mockRestore();
    }
  });
});

// ── The contract, the FAILED read and the removal of 57e's `again_of` ─────────────────────────────────────────────────────────────────

const FAILED: RunProjection = Object.freeze({ run_ref: RUN, question_line: "Will AI tutors replace homework help?", state: "FAILED",
  terminal_reason: "RUNNER_EXECUTION_FAILED:PROVIDER_CALL_FAILED", hold_until: null });

describe("the contract", () => {
  it("names the refusal of a failed debate that cannot continue, and the press with no room left, as data", () => {
    expect(RUN_NOT_CONTINUABLE).toBe("RUN_NOT_CONTINUABLE");
    expect(RUN_CONTINUE_NO_ROOM).toBe("RUN_CONTINUE_NO_ROOM");
    for (const code of [RUN_NOT_CONTINUABLE, RUN_CONTINUE_NO_ROOM]) {
      expect(RunNotContinuedSchema.parse({ error: code, message: code })).toEqual({ error: code, message: code });
    }
    expect(RunNotContinuedSchema.safeParse({ error: RUN_NOT_CONTINUABLE, message: RUN_CONTINUE_NO_ROOM }).success).toBe(false);
    expect(RunNotContinuedSchema.safeParse({ error: "RUN_NOT_PAUSED", message: "RUN_NOT_PAUSED" }).success).toBe(false);
  });

  it("`continuable` (renamed from 57e's `reusable`) rides a FAILED run only, last and optional", () => {
    // Task 57m: `keeps_failing` follows it, and (0257) the email tick beside it; then a finished run's share of the month, and (0243) what
    // the debate was expected to take and what a running one used so far. 0261: `ended`, which stands in their place once the team ended it.
    // Finding 24: when a running one is usually ready (`ready_by`) follows, and what a waiting one waits for (`waits_for_ais`) is last.
    expect(Object.keys(RunProjectionSchema.shape).slice(-11)).toEqual(["quota_used", "continuable", "keeps_failing", "finished_mail", "ended",
      "quota_share_basis_points", "quota_expected", "quota_so_far_basis_points", "quota_own_work_basis_points", "ready_by", "waits_for_ais"]);
    expect(RunProjectionSchema.safeParse({ ...FAILED, continuable: true }).success).toBe(true);
    expect(RunProjectionSchema.safeParse(FAILED).success).toBe(true);
    expect(RunProjectionSchema.safeParse({ ...FAILED, continuable: false }).success).toBe(false);
    expect(RunProjectionSchema.safeParse({ ...FAILED, state: "RUNNING", terminal_reason: null, continuable: true }).success).toBe(false);
    expect(RunProjectionSchema.safeParse({ ...FAILED, reusable: true }).success).toBe(false);
  });

  it("Task 57m: `keeps_failing` rides a FAILED run only, last and optional, and never beside `continuable`", () => {
    expect(RunProjectionSchema.safeParse({ ...FAILED, keeps_failing: true }).success).toBe(true);
    expect(RunProjectionSchema.safeParse({ ...FAILED, keeps_failing: false }).success).toBe(false);
    expect(RunProjectionSchema.safeParse({ ...FAILED, state: "RUNNING", terminal_reason: null, keeps_failing: true }).success).toBe(false);
    expect(RunProjectionSchema.safeParse({ ...FAILED, continuable: true, keeps_failing: true }).success).toBe(false);
  });

  it("0257, 0300: `finished_mail` rides only beside `keeps_failing`, or while it waits for AIs", () => {
    const waits = { ...FAILED, state: "WAITING", terminal_reason: null, waits_until: "2026-11-04T10:01:00.000Z" };
    expect(RunProjectionSchema.safeParse({ ...waits, waits_for_ais: "BUSY", finished_mail: true }).success).toBe(true);
    expect(RunProjectionSchema.safeParse({ ...waits, finished_mail: true }).success).toBe(false);
    expect(RunProjectionSchema.safeParse({ ...FAILED, keeps_failing: true, finished_mail: true }).success).toBe(true);
    expect(RunProjectionSchema.safeParse({ ...FAILED, finished_mail: true }).success).toBe(false);
    expect(RunProjectionSchema.safeParse({ ...FAILED, continuable: true, finished_mail: true }).success).toBe(false);
    expect(RunProjectionSchema.safeParse({ ...FAILED, keeps_failing: true, finished_mail: false }).success).toBe(false);
  });

  it("0261: `ended` rides a FAILED run only, never beside `continuable`, `keeps_failing` or `finished_mail`", () => {
    expect(RunProjectionSchema.safeParse({ ...FAILED, ended: true }).success).toBe(true);
    expect(RunProjectionSchema.safeParse({ ...FAILED, ended: true, quota_used: "NONE" }).success).toBe(true);
    expect(RunProjectionSchema.safeParse({ ...FAILED, ended: false }).success).toBe(false);
    expect(RunProjectionSchema.safeParse({ ...FAILED, state: "RUNNING", terminal_reason: null, ended: true }).success).toBe(false);
    for (const other of [{ continuable: true }, { keeps_failing: true }, { keeps_failing: true, finished_mail: true }]) {
      expect(RunProjectionSchema.safeParse({ ...FAILED, ended: true, ...other }).success, JSON.stringify(other)).toBe(false);
    }
  });

  it("57e's `again_of` is gone from the ask: an ask that sends it is refused like any unknown member", () => {
    expect(Object.keys(AskRequestSchema.shape)).not.toContain("again_of");
    expect(Object.keys(AskRequestSchema.shape).slice(-6)).toEqual(["saved_question_id", "dig_brief_ref", "reads_typed_texts", "before_start_id", "may_wait", "wait_for_others"]);
  });

  it("the typed client's continueRun answers both refusals as data; anything else stays an error", async () => {
    const over = (status: number, body: unknown) => createContractClient("https://debate.example", (async () =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as unknown as typeof fetch,
    { mode: "cookie", csrfToken: () => "csrf-1" });
    for (const code of [RUN_NOT_CONTINUABLE, RUN_CONTINUE_NO_ROOM]) {
      expect(await over(409, { error: code, message: code }).continueRun(RUN)).toEqual({ error: code, message: code });
    }
    await expect(over(409, { error: "RUN_NOT_PAUSED", message: "RUN_NOT_PAUSED" }).continueRun(RUN)).rejects.toMatchObject({ status: 409 });
  });
});

describe("GET /v1/runs/{id}: a failed debate says `continuable` exactly when the route would continue it", () => {
  function readOver(run: RunProjection, facts: RunContinueFacts | null) {
    const application = { readRun: async () => run, readRunQuotaUsed: async () => "SOME" as const } as unknown as AskApplication;
    const asked: string[] = [];
    const api = buildApi({
      application, sessions: testSessionApplication([OWNER]), allowedOrigin: TEST_APP_ORIGIN,
      failedRunContinue: { store: { readContinue: async (ownerRef: string, runId: string) => { asked.push(`${ownerRef}:${runId}`); return facts; },
        readGradedOlderWay: async () => false, reopen: async () => "NOT_FAILED" as const } }
    } as never);
    return { api, asked, read: () => api.inject({ method: "GET", url: `/v1/runs/${RUN}`, headers: testSessionHeaders(OWNER) }) };
  }

  it("continuable: true for the person's own continuable failed debate, beside quota_used", async () => {
    const h = readOver(FAILED, STOPPED);
    expect((await h.read()).json()).toEqual({ ...FAILED, quota_used: "SOME", continuable: true });
    expect(h.asked).toEqual([`${OWNER.authenticated.ownerRef}:${RUN}`]);
    await h.api.close();
  });

  it("absent when it is not continuable, cannot be read, or the read fails; never read for a debate that did not fail", async () => {
    for (const facts of [{ ...STOPPED, content_live: false }, { ...STOPPED, terminal_reason: "RUNNER_EXECUTION_FAILED:PERSON_ALLOWANCE_REACHED" }, null]) {
      const h = readOver(FAILED, facts);
      expect((await h.read()).json()).toEqual({ ...FAILED, quota_used: "SOME" });
      await h.api.close();
    }
    const running = readOver({ ...FAILED, state: "RUNNING", terminal_reason: null }, STOPPED);
    expect((await running.read()).json()).not.toHaveProperty("continuable");
    expect(running.asked).toEqual([]);
    await running.api.close();
  });

  it("Task 57j: a debate an update set aside says continuable exactly where Continue would move it to this release", async () => {
    const setAside = { ...FAILED, terminal_reason: "RUN_SET_ASIDE:BACKSTOP" };
    const facts = { ...STOPPED, terminal_reason: "RUN_SET_ASIDE:BACKSTOP", waived: true };
    const over = (destination: Readonly<{ releaseKey: string; registerVersion: number }> | null | undefined) => {
      const application = { readRun: async () => setAside, readRunQuotaUsed: async () => "NONE" as const } as unknown as AskApplication;
      return buildApi({
        application, sessions: testSessionApplication([OWNER]), allowedOrigin: TEST_APP_ORIGIN,
        failedRunContinue: { store: { readContinue: async () => facts, readGradedOlderWay: async () => false, reopen: async () => "NOT_FAILED" as const } },
        ...(destination === undefined ? {} : { runHandover: { destinationOf: async () => destination, resumeInRelease: async () => "RECORDED" as const } })
      } as never);
    };
    for (const [destination, continuable] of [[{ releaseKey: "r23-aaaaaaaaaaaa", registerVersion: 7 }, true], [null, false], [undefined, false]] as const) {
      const api = over(destination);
      const body = (await api.inject({ method: "GET", url: `/v1/runs/${RUN}`, headers: testSessionHeaders(OWNER) })).json();
      expect(body, String(destination)).toEqual({ ...setAside, quota_used: "NONE", ...(continuable ? { continuable: true } : {}) });
      await api.close();
    }
  });

  it("Task 57m: after two continues that fail, `keeps_failing: true` and no `continuable`; the mark only for this reason", async () => {
    const keeps = readOver(FAILED, { ...STOPPED, failed_continues: 2, reopened: true });
    expect((await keeps.read()).json()).toEqual({ ...FAILED, quota_used: "SOME", keeps_failing: true });
    await keeps.api.close();
    const once = readOver(FAILED, { ...STOPPED, failed_continues: 1, reopened: true });
    expect((await once.read()).json()).toEqual({ ...FAILED, quota_used: "SOME", continuable: true });
    await once.api.close();
    const erased = readOver(FAILED, { ...STOPPED, failed_continues: 2, reopened: true, content_live: false });
    expect((await erased.read()).json()).toEqual({ ...FAILED, quota_used: "SOME" });
    await erased.api.close();
  });

  it("Task 57h: absent for a debate's own call budget used up and for each path set that can never run", async () => {
    for (const reason of ["RUNNER_EXECUTION_FAILED:RUN_COST_ENVELOPE_EXHAUSTED", ...RUN_PATH_SET_REFUSALS]) {
      const h = readOver({ ...FAILED, terminal_reason: reason }, { ...STOPPED, terminal_reason: reason });
      expect((await h.read()).json(), reason).toEqual({ ...FAILED, terminal_reason: reason, quota_used: "SOME" });
      await h.api.close();
    }
  });
});

describe("57e's Ask again link is removed", () => {
  it("no again_of, no askAgainOf and no reader of what a failed question kept for a new ask", () => {
    const api = readFileSync(new URL("../../apps/api/src/index.ts", import.meta.url), "utf8");
    for (const gone of ["again_of", "askAgainOf", "askAgainHandOverOf", "readAskAgainSource", "readAskAgain", "./ask-again.js"]) {
      expect(api.includes(gone), gone).toBe(false);
    }
    expect(existsSync(new URL("../../apps/api/src/ask-again.ts", import.meta.url))).toBe(false);
  });
});

// ── The end game, stage 2, Task 23b: an older release's final answer that could not stand is the site's, whoever writes the new one ───────

describe("the charges of an older final answer (takeOlderEndGame)", () => {
  const [WRITE, CHECK, ATTACK, REPAIR] = ["COMPOSER:SYNTHESIZER:INITIAL:1", "POST_COMPOSE_R9:EVALUATOR:1", "ENDGAME:ATTACK:1", "COMPOSER:SYNTHESIZER:RETRY:2"] as const;
  const [N1, N2] = ["1".repeat(64), "2".repeat(64)] as const;
  const NOW = { contractHash: "new", notebookHash: N2 };
  const KEYS = [WRITE, CHECK, ATTACK, REPAIR];
  const older = (callSiteKey: string, attemptId: string, over: Partial<RecordedAttempt> = {}) => attempt({ callSiteKey, attemptId, outcome: "OK", promptFingerprint: attemptId,
    contractHash: "old", contractId: "end-game.write.v1", notebookHash: N1, artifact: artifact("{}"), ...over });

  it("every open charge of another seal at the turn's names, by any AI, answered or not, once; an unreadable instruction counts as one", () => {
    const book = bookOf([older(WRITE, "w"), older(CHECK, "c", { actorRef: "preview:other" }), older(ATTACK, "a", { outcome: "TIMED_OUT", artifact: null }),
      older(REPAIR, "r", { contractId: null }), older(`REPAIR:STRUCTURE:${WRITE}`, "s", { contractId: null })]);
    expect([...book.takeOlderEndGame!(KEYS, NOW)!].sort()).toEqual(["a", "c", "r", "s", "w"]);
    expect(book.redoCredits).toBe(0);
    expect(book.takeOlderEndGame!(KEYS, NOW)).toBeNull();
  });

  it("never an ordinary answer's, never one of this seal, never one at another name", () => {
    const book = bookOf([older(WRITE, "o", { contractId: "report.answer.v6" }), older(CHECK, "n", { contractHash: "new" }), older("COMPOSER:SYNTHESIZER:RETRY:5", "t"), older("PANEL:n1:a", "p")]);
    expect(book.takeOlderEndGame!(KEYS, NOW)).toBeNull();
    expect(book.redoCredits).toBe(4);
  });

  it("an older writing that stands keeps its charges, and so does its whole turn", () => {
    const book = bookOf([older(WRITE, "w"), older(CHECK, "c")]);
    const same = { contractHash: "new", notebookHash: N1 };
    const stands = book.take({ callSiteKey: WRITE, providerRef: "preview:vendor", fingerprint: "another", ...same })!;
    expect(stands.stood).toBe(true);
    book.settleReplay!(stands);
    expect(book.takeOlderEndGame!(KEYS, same)).toBeNull();
    expect(book.redoCredits).toBe(1);
  });
});
