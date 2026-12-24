import { randomUUID } from "node:crypto";
import { RUN_PATH_SET_REFUSALS, RUN_STOPS_NOT_OURS } from "@debateai/battery";
import { exhaustive, teamAlarmLine, type StaffContext } from "@debateai/kernel";
import type { FailedTaskEndReason, FailedTaskEndResponse, FailedTaskItem, FailedTaskReopenResponse, FailedTasksPage } from "@debateai/contract";
import { decrypt, type CryptoEnvelope, type ReadableUserDekStore } from "@debateai/crypto";
import type {
  FailedRunEnded, FailedRunFacts, FailedRunReopened, FailedTaskListed, FinishedMailClaim, FinishedMailOutcome, UnstartedMailClaim, PostgresFailedTasksStaffRepository,
  PostgresFinishedMailSweepRepository, PostgresRunFailureMailRepository, PostgresWaitingReopenRepository, RunFailureMailClaim, SkippedTurnListed
} from "@debateai/db";
import { isSingleDeliverableRecipient, type TemplatedMailChannel } from "./mail-channel.js";
import type { ContinuedRunWake, RunHandoverPort } from "./month-pause.js";
import { gatedInterval, type ReleaseGate } from "./release-loops.js";
import {
  failedRunReopenable, RUN_SETUP_FAULTS, runSetupKindOf, setAsideMoves, stopIsOurs, stopIsSetAside, stopToldToSupport, type RunContinueFacts, type RunSetupCode
} from "./run-continue.js";

/**
 * FAILED DEBATES AND DIGS, AND REOPEN (migration 0257). The person's own Continue stays as it is (two tries, ./run-continue.ts). After that,
 * and only after that, a debate or a dig waits for the team: once the cause is fixed, the Owner or a member allowed to read AI work presses
 * Reopen on the Team page, and it goes on by itself exactly as if its person had pressed Continue (0168's own re-open, the same work item,
 * the same wake); every call already answered is replayed, never bought again, and only what never ran is its person's. While the person
 * may still press Continue, Reopen is refused (a team Reopen that failed would use up one of theirs). Past their two, every other
 * condition of Continue is asked: its stop is ours (`stopIsOurs`, the one rule) or an upload's set-aside that moves to
 * this release, its content is live, its account is active and not closing, a step's tries are not used up, it is not paused at the
 * month wall, and the site's day has room. When its person's month has no room the press waits, and a sweep here re-opens it once the
 * same room check passes. A re-opened work item that fails again goes straight back to FAILED (its one automatic retry was used before):
 * one press is one try, at most five a work item.
 *
 * Also here, each on the API's system login outside any request: the email to a person who ticked "Email me when it has finished" (once,
 * when the debate's or dig's newest work item is DONE), the support email of each failure of ours, and the twelve months' retire.
 * Ids and codes only in every line, list and team email: never the person, their address or a word of the debate.
 *
 * THE END OF A DEBATE THAT CANNOT CONTINUE (migration 0261). On a debate or dig waiting for the team, the same people press "End: cannot
 * be continued" with one reason from a fixed list: it is final (nothing re-opens it, the database refuses), its person's page says it
 * cannot continue, and everything it was charged for is taken out of its person's month (the site takes the whole run over, as an upload's
 * set-aside). It ends by itself too, with no member, once its fifth Reopen failed or once it has waited with its failure records 12 months
 * old; the database writes each such end's team alarm row with it. A person who ticked "Email me when it has finished" gets one email that
 * it cannot be continued. A debate that failed before failure records were written is listed too, with no failures and its stored code.
 *
 * TURNS SKIPPED (migration 0268). When our own code fails on one AI turn, the runner skips only that turn and the debate goes on. Each such
 * turn is listed apart, beside the list, read by the same route under the same rule of who may read: its debate, step, turn, code, cause
 * and place. A skipped turn is never a failed debate, so it changes no item of the list and offers neither Reopen nor End.
 */

/** 0257's facts read as 0168's are, for the one rule of ./run-continue.ts. */
export function continueFactsOf(facts: FailedRunFacts): RunContinueFacts {
  return Object.freeze({ state: facts.state === "OPEN" ? "OPEN" : facts.state, terminal_reason: facts.terminal_reason, content_live: facts.content_live,
    waived: facts.waived, settled: facts.settled, paused: facts.paused, reopened: facts.reopened, failed_continues: facts.failed_continues });
}

/** Why a failed debate cannot be re-opened (null: it can), the API's own rule first, then the database's facts. */
export function reopenRefusalOf(facts: FailedRunFacts, moves: boolean): FailedTaskItem["why"] {
  if (facts.erased) return "GONE";
  if (facts.account !== "ACTIVE") return "ACCOUNT";
  // A set-aside that is never continued (one company left at the first pickup) is never reopened either, wherever it would move.
  if (!stopIsOurs(facts.terminal_reason) && !setAsideMoves(facts.terminal_reason, moves)) return "NOT_OURS";
  if (!facts.content_live) return "GONE";
  return failedRunReopenable(continueFactsOf(facts), moves) ? null : "NOT_CONTINUABLE";
}

/** The team's Reopens of this debate, newest first, as the list names them. */
const newestReopen = (facts: FailedRunFacts) => facts.reopens[0] ?? null;

/**
 * Where a listed debate or dig stands, and whether Reopen is offered. `moves`: an upload's set-aside would move to this release (the list
 * reads it as moving: the press asks the hand-over itself).
 */
export function failedTaskStateOf(item: FailedTaskListed, mayPress: boolean): Readonly<{ state: FailedTaskItem["state"]; why: FailedTaskItem["why"];
  mayReopen: boolean }> {
  const reopen = newestReopen(item);
  const failedSinceReopen = reopen !== null && reopen.state === "REOPENED" && reopen.work_item_id === item.work_item_id;
  if (item.erased) return Object.freeze({ state: "DELETED", why: "GONE", mayReopen: false });
  // 0261: an ended one never goes on; its end says who, when and why.
  if (item.end != null) return Object.freeze({ state: "ENDED", why: null, mayReopen: false });
  if (item.state === "OPEN") {
    const running = failedSinceReopen && item.failures[0] !== undefined && Date.parse(item.failures[0].failed_at) < Date.parse(reopen.reopened_at!)
      ? "RUNNING_AFTER_REOPEN" : item.failures[0]?.outcome === "PARKED" ? "RETRYING" : "RUNNING_AFTER_CONTINUE";
    return Object.freeze({ state: running, why: null, mayReopen: false });
  }
  if (item.state === "DONE") {
    return Object.freeze({ state: item.reopens.some((press) => press.state === "REOPENED") ? "FINISHED_AFTER_REOPEN" : "FINISHED", why: null, mayReopen: false });
  }
  if (reopen !== null && reopen.state === "WAITING") return Object.freeze({ state: "WAITING_FOR_ROOM", why: null, mayReopen: false });
  const why = reopenRefusalOf(item, stopIsSetAside(item.terminal_reason));
  if (why !== null) return Object.freeze({ state: why === "NOT_OURS" ? "NOT_OURS" : "NOT_CONTINUABLE", why, mayReopen: false });
  // Reopen is only for a debate whose person's two Continues failed: while the person may still press Continue, a team Reopen that
  // failed would use up one of theirs. The list shows such a debate with no button.
  if (personMayContinue(item)) return Object.freeze({ state: "CAN_CONTINUE", why: null, mayReopen: false });
  const mayReopen = mayPress && item.team_presses < 5;
  if (failedSinceReopen) return Object.freeze({ state: "FAILED_AGAIN_AFTER_REOPEN", why: null, mayReopen });
  return Object.freeze({ state: "WAITING_FOR_REOPEN", why: null, mayReopen });
}

/**
 * Whether the person's own Continue is still offered: fewer than two of their Continues failed (0168 counts them; ./run-continue.ts stops
 * Continue at two). The database's door asks the same of the same count.
 */
export function personMayContinue(facts: FailedRunFacts): boolean {
  return facts.failed_continues < 2;
}

/**
 * 0261: the states "End: cannot be continued" is offered on: failed on our side, its person's two Continues failed, and waiting for the team
 * (a Reopen, or room in its person's month: End drops that waiting press); never an upload's set-aside, which Reopen moves to this release.
 * The database's door asks everything again.
 */
const END_STATES: ReadonlySet<FailedTaskItem["state"]> = new Set(["WAITING_FOR_REOPEN", "FAILED_AGAIN_AFTER_REOPEN", "WAITING_FOR_ROOM"]);

/** The states "Reopen all with this code" takes: failed on our side and waiting for the team (never one whose person can still press Continue). */
const BULK_STATES: ReadonlySet<FailedTaskItem["state"]> = new Set(["WAITING_FOR_REOPEN", "FAILED_AGAIN_AFTER_REOPEN"]);
/** "Reopen all with this code": at most this many a press, each its own press and its own audit row. */
const REOPEN_ALL_MAX = 20;

/**
 * Why no email went, as the team's list says it. A set-up failure (RUN_SETUP_FAILED:…) was skipped as NOT_OURS by 0257's rule; since 0267
 * one that is a fault of ours is emailed, so its NOT_OURS reads by its code: not a fault, a code that cannot tell a fault from a refusal,
 * a waiting debate's stand-in whose restart failed (the debate keeps its place), or a fault the older rule skipped (a row written before 0267, or by the release before's sweep while both ran: only 0257's rule ever
 * writes NOT_OURS for a fault). Every other reason as stored.
 */
export function mailSkippedReasonShown(code: string, stored: FailedTaskListed["failures"][number]["mail_skipped_reason"]):
  FailedTaskItem["failures"][number]["mail_skipped_reason"] {
  const kind = runSetupKindOf(code);
  if (stored !== "NOT_OURS" || kind === null) return stored;
  return kind === "NOT_A_FAULT" ? "SETUP_NOT_A_FAULT" : kind === "UNCLEAR" ? "SETUP_UNCLEAR" : kind === "STAND_IN" ? "SETUP_STAND_IN"
    : "SETUP_OLDER_RULE";
}

/**
 * Whether its email went, as the list says it. A set-up failure's QUEUED email reads SETUP_WAITING only when the database says the day's
 * share holds it back now (`held`, 0267's staff.read_setup_mail_held); one just queued, waiting for a retry or being sent reads QUEUED.
 */
export function mailStateShown(code: string, stored: FailedTaskListed["failures"][number]["mail_state"], held: boolean):
  FailedTaskItem["failures"][number]["mail_state"] {
  return stored === "QUEUED" && held && runSetupKindOf(code) !== null ? "SETUP_WAITING" : stored;
}

/** The held set-up emails as keys `run_id:failure_no`, for `failedTasksPageOf`. */
export function heldSetupMailKeys(held: readonly Readonly<{ run_id: string; failure_no: number }>[]): ReadonlySet<string> {
  return new Set(held.map((row) => `${row.run_id.toLowerCase()}:${String(row.failure_no)}`));
}

/**
 * The list as the page reads it: each debate's state, whether Reopen is offered, and each waiting code with how many carry it; and
 * (0268) the turns skipped in the same days, as they were read, each only with its ids, codes, keys and positions.
 */
export function failedTasksPageOf(list: Readonly<{ items: readonly FailedTaskListed[]; may_press: boolean }>,
  heldSetupMail: ReadonlySet<string> = new Set(), skipped: readonly SkippedTurnListed[] = []): FailedTasksPage {
  const items: FailedTaskItem[] = list.items.map((item) => {
    const stood = failedTaskStateOf(item, list.may_press);
    return {
      run_id: item.run_id, debate_run_id: item.debate_run_id, dig: item.dig, state: stood.state, why: stood.why,
      newest_failure_at: item.newest_failure_at,
      failures: item.failures.map((failure) => ({ failure_no: failure.failure_no, work_item_id: failure.work_item_id, failed_at: failure.failed_at,
        outcome: failure.outcome, code: failure.code, step: failure.step, path_ref: failure.path_ref, call_site_key: failure.call_site_key,
        place: failure.place,
        mail_state: mailStateShown(failure.code, failure.mail_state, heldSetupMail.has(`${item.run_id.toLowerCase()}:${String(failure.failure_no)}`)),
        mail_skipped_reason: mailSkippedReasonShown(failure.code, failure.mail_skipped_reason) })),
      failed_continues: item.failed_continues, team_presses: item.team_presses, texts_kept_until: item.texts_kept_until,
      finished_mail: item.finished_mail,
      reopens: item.reopens.map((press) => ({ press_no: press.press_no, pressed_at: press.pressed_at, staff_id: press.staff_id, state: press.state,
        reopened_at: press.reopened_at, room_expected_at: press.room_expected_at, dropped_reason: press.dropped_reason })),
      may_reopen: stood.mayReopen,
      end: item.end == null ? null : { ended_at: item.end.ended_at, ended_by: item.end.ended_by, staff_id: item.end.staff_id, reason: item.end.reason },
      may_end: list.may_press && END_STATES.has(stood.state) && !stopIsSetAside(item.terminal_reason),
      // A debate that failed before failure records were written: no failures, and the code its work item stored, when it is one.
      ...(item.failures.length === 0 ? { failed_before_records: true as const, stored_code: storedCodeOf(item.terminal_reason) } : {})
    };
  });
  const counts = new Map<string, number>();
  for (const item of items) {
    const code = item.failures[0]?.code;
    if (code !== undefined && item.may_reopen && BULK_STATES.has(item.state)) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return { items, may_press: list.may_press, codes: [...counts].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : 1)),
    skipped_turns: skipped.map(skippedTurnOf) };
}

/** 0268: one skipped turn as the page reads it. */
function skippedTurnOf(turn: SkippedTurnListed): NonNullable<FailedTasksPage["skipped_turns"]>[number] {
  return { run_id: turn.run_id, debate_run_id: turn.debate_run_id, dig: turn.dig, skip_no: turn.skip_no, skipped_at: turn.skipped_at,
    step: turn.step, cause: turn.cause, code: turn.code, path_ref: turn.path_ref, call_site_key: turn.call_site_key, place: turn.place };
}

/** A stored terminal reason as a code (after the runner's prefix), or null when it is not one. */
const RUN_CODE = /^[0-9A-Z_]{1,64}(:[0-9A-Z_]{1,64}){0,2}$/u;
export function storedCodeOf(terminalReason: string | null): string | null {
  if (terminalReason === null) return null;
  const code = terminalReason.startsWith("RUNNER_EXECUTION_FAILED:") ? terminalReason.slice("RUNNER_EXECUTION_FAILED:".length) : terminalReason;
  return RUN_CODE.test(code) ? code : null;
}

/** The runs "Reopen all with this code" presses, oldest newest-failure first, at most REOPEN_ALL_MAX. */
export function reopenAllCandidates(page: FailedTasksPage, code: string): readonly string[] {
  return page.items.filter((item) => item.may_reopen && BULK_STATES.has(item.state) && item.failures[0]?.code === code)
    .sort((a, b) => Date.parse(a.newest_failure_at) - Date.parse(b.newest_failure_at)).slice(0, REOPEN_ALL_MAX).map((item) => item.run_id);
}

/** The room a Reopen needs, as a Continue's (./run-continue.ts continueRoomOf), read for the debate's own person. */
export interface FailedTaskRoom {
  /** The person's pool (every window of theirs, a team's month for a funded person) is not empty. */
  personHasRoom(ownerRef: string, now: Date): Promise<boolean>;
  /** When the person's pool has room again: the end of the windows that are full; null when it cannot be known (a team's month). */
  personRoomBackAt(ownerRef: string, now: Date): Promise<Date | null>;
  /** The site's day is below its ceiling. */
  siteDayHasRoom(now: Date): Promise<boolean>;
}

export type FailedTaskReopenPorts = Readonly<{
  repository: Pick<PostgresFailedTasksStaffRepository, "readReopenFacts" | "reopen">;
  /** Absent: no limits (local mode), as the person's Continue. */
  room?: FailedTaskRoom;
  handover?: RunHandoverPort;
  wake?: ContinuedRunWake;
  log?: (line: string) => void;
}>;

const answer = (outcome: FailedTaskReopenResponse["outcome"], why: FailedTaskReopenResponse["why"] = null, roomExpectedAt: Date | null = null)
  : FailedTaskReopenResponse => Object.freeze({ outcome, why, room_expected_at: roomExpectedAt === null ? null : roomExpectedAt.toISOString() });

/**
 * One press of Reopen. The debate's facts are read behind the list's own door (null: nothing to re-open); the API's rule judges its stop;
 * the room is read for its own person; the alert is asked for only once a press would do something; then the database's door re-checks
 * everything else under the debate's lock, re-opens it (or keeps it waiting for room) and writes the audit row in the same transaction.
 */
export async function reopenFailedTask(input: Readonly<{ context: StaffContext; tokenHash: string; runId: string; operationId: string; offered: boolean;
  now: Date; alert: () => Promise<unknown>; bulk?: boolean }>, ports: FailedTaskReopenPorts): Promise<FailedTaskReopenResponse> {
  const facts = await ports.repository.readReopenFacts(input.context, input.tokenHash, input.runId, input.offered);
  if (facts === null || facts.state === "DONE") return answer("NOT_FAILED");
  // 0261: End is final; the database's door refuses it too.
  if (facts.end != null) return answer("ENDED");
  if (facts.state === "OPEN" || facts.reopens[0]?.state === "WAITING") return answer("ALREADY_RUNNING");
  if (facts.terminal_reason === null || facts.owner_ref === null) return answer("NOT_CONTINUABLE", "NOT_CONTINUABLE");
  const setAside = stopIsSetAside(facts.terminal_reason);
  const moving = setAside && ports.handover !== undefined ? await ports.handover.destinationOf(input.runId) : null;
  const why = reopenRefusalOf(facts, moving !== null);
  if (why !== null) return answer("NOT_CONTINUABLE", why);
  if (personMayContinue(facts)) return answer("CAN_CONTINUE");
  if (facts.team_presses >= 5) return answer("USED_UP");
  let wait = false;
  let roomExpectedAt: Date | null = null;
  if (ports.room !== undefined) {
    if (!(await ports.room.siteDayHasRoom(input.now))) return answer("DAY_LIMIT");
    if (!(await ports.room.personHasRoom(facts.owner_ref, input.now))) {
      wait = true;
      roomExpectedAt = await ports.room.personRoomBackAt(facts.owner_ref, input.now).catch(() => null);
    }
  }
  const destination = setAside ? moving : ports.handover === undefined ? null : await ports.handover.destinationOf(input.runId);
  const pressed = await ports.repository.reopen({ context: input.context, tokenHash: input.tokenHash, runId: input.runId,
    seenReason: facts.terminal_reason, operationId: input.operationId, alert: await input.alert(), offered: input.offered, wait,
    roomExpectedAt, destination, bulk: input.bulk === true });
  return await answered(pressed, input.runId, roomExpectedAt, ports);
}

async function answered(pressed: FailedRunReopened, runId: string, roomExpectedAt: Date | null, ports: FailedTaskReopenPorts): Promise<FailedTaskReopenResponse> {
  switch (pressed.outcome) {
    case "REOPENED":
      await wakeRun(runId, ports);
      return answer("STARTED");
    case "WAITING": return answer("WAITING_FOR_ROOM", null, roomExpectedAt);
    case "ALREADY":
    case "RUNNING": return answer("ALREADY_RUNNING");
    case "NOT_FAILED": return answer("NOT_FAILED");
    case "NOT_CONTINUABLE": return answer("NOT_CONTINUABLE", pressed.why ?? "NOT_CONTINUABLE");
    case "CHANGED": return answer("CHANGED");
    case "CAN_CONTINUE": return answer("CAN_CONTINUE");
    case "USED_UP": return answer("USED_UP");
    case "BULK_FULL": return answer("BULK_FULL");
    case "SWITCHING": return answer("SWITCHING");
    case "ENDED": return answer("ENDED");
    default: return exhaustive(pressed.outcome);
  }
}

export type FailedTaskEndPorts = Readonly<{ repository: Pick<PostgresFailedTasksStaffRepository, "readReopenFacts" | "end"> }>;

const ended = (outcome: FailedTaskEndResponse["outcome"], why: FailedTaskEndResponse["why"] = null): FailedTaskEndResponse =>
  Object.freeze({ outcome, why });

/**
 * 0261: one press of "End: cannot be continued", with its one reason. The debate's facts are read behind the list's own door; the API's
 * rule judges its stop exactly as for a Reopen (only a debate whose page promised to go on, its person's two Continues failed, is ended);
 * the alert is asked for only once the press would do something; then the database's door re-checks everything under the debate's locks,
 * drops a press waiting for room, gives the whole run back and writes the end and its audit row in one transaction. An upload's set-aside
 * is never ended (SET_ASIDE): Reopen moves it to this release, where it can go on, and the database would refuse it as a stop not ours.
 */
export async function endFailedTask(input: Readonly<{ context: StaffContext; tokenHash: string; runId: string; operationId: string; offered: boolean;
  reason: FailedTaskEndReason; alert: () => Promise<unknown> }>, ports: FailedTaskEndPorts): Promise<FailedTaskEndResponse> {
  const facts = await ports.repository.readReopenFacts(input.context, input.tokenHash, input.runId, input.offered);
  if (facts === null || facts.state === "DONE") return ended("NOT_FAILED");
  if (facts.end != null) return ended("ALREADY_ENDED");
  if (facts.state === "OPEN") return ended("ALREADY_RUNNING");
  if (facts.terminal_reason === null) return ended("NOT_CONTINUABLE", "NOT_CONTINUABLE");
  if (stopIsSetAside(facts.terminal_reason)) return ended("SET_ASIDE");
  const why = reopenRefusalOf(facts, false);
  if (why !== null) return ended("NOT_CONTINUABLE", why);
  if (personMayContinue(facts)) return ended("CAN_CONTINUE");
  const done = await ports.repository.end({ context: input.context, tokenHash: input.tokenHash, runId: input.runId, seenReason: facts.terminal_reason,
    notOurs: RUN_STOP_CODES_NOT_OURS, reason: input.reason, operationId: input.operationId, alert: await input.alert(), offered: input.offered });
  return endAnswered(done);
}

function endAnswered(done: FailedRunEnded): FailedTaskEndResponse {
  switch (done.outcome) {
    case "ENDED": return ended("ENDED");
    case "ALREADY":
    case "ALREADY_ENDED": return ended("ALREADY_ENDED");
    case "RUNNING": return ended("ALREADY_RUNNING");
    case "NOT_FAILED": return ended("NOT_FAILED");
    case "CHANGED": return ended("CHANGED");
    case "CAN_CONTINUE": return ended("CAN_CONTINUE");
    case "NOT_CONTINUABLE": return ended("NOT_CONTINUABLE", done.why ?? "NOT_CONTINUABLE");
    default: return exhaustive(done.outcome);
  }
}

/** The team alarm of an end by itself: the run, its kind and reason, and how many charged attempts the site took over. */
export const FAILED_RUN_ENDED_BY_ITSELF = "FAILED_RUN_ENDED_BY_ITSELF" as const;

/**
 * 0261: the waits that end by themselves, each ended by the database exactly as a press would with no member (its fifth Reopen failed, or it
 * still waits with its failure records 12 months old), at most 50 a pass. The database writes each end's team alarm row in the same
 * transaction, so none is lost; here each is also the alarm's journal line (never handed to the sink, which would write the row twice).
 * Returns how many ended.
 */
export async function endWaitingRuns(ports: Readonly<{ repository: Pick<PostgresWaitingReopenRepository, "endWaiting">; log?: (line: string) => void }>)
  : Promise<number> {
  const done = await ports.repository.endWaiting(50, RUN_STOP_CODES_NOT_OURS);
  const log = ports.log ?? ((line: string) => console.warn(line));
  for (const one of done) log(JSON.stringify(teamAlarmLine(FAILED_RUN_ENDED_BY_ITSELF, { runId: one.run_id, endedBy: one.ended_by, reason: one.reason })));
  return done.length;
}

/** The run's runner is woken; a wake that fails is only logged, as the runner's own lapsed re-send takes the item within five minutes. */
async function wakeRun(runId: string, ports: Pick<FailedTaskReopenPorts, "wake" | "log">): Promise<void> {
  try {
    await ports.wake?.wake(runId);
  } catch (error) {
    const code = typeof (error as { code?: unknown } | null)?.code === "string" ? String((error as { code: string }).code) : "UNTYPED";
    (ports.log ?? ((line: string) => console.warn(line)))(JSON.stringify({ kind: "DEBATEAI_FAILED_RUN_REOPEN_WAKE", event: "WAKE_FAILED",
      code: /^[A-Z0-9_]{1,64}$/u.test(code) ? code : "UNTYPED" }));
  }
}

/**
 * "Reopen all with this code": the list read again (the last 30 days, and every debate waiting for a Reopen), then each debate waiting
 * for the team whose newest failure has this code, oldest first, at most REOPEN_ALL_MAX: each its own press, with its own operation, alert
 * and audit row, and each bounded exactly as a single press. The database starts at most 20 of these presses in a minute under one lock,
 * however many members press at once: the first refused one (BULK_FULL) ends the run of presses.
 */
export async function reopenAllWithCode(input: Readonly<{ context: StaffContext; tokenHash: string; code: string; offered: boolean; now: Date;
  alert: (runId: string, operationId: string) => Promise<unknown> }>, ports: FailedTaskReopenPorts & Readonly<{ repository: Pick<PostgresFailedTasksStaffRepository, "readList"> }>)
  : Promise<ReadonlyArray<FailedTaskReopenResponse & Readonly<{ run_id: string }>>> {
  const page = failedTasksPageOf(await ports.repository.readList(input.context, input.tokenHash, 30, input.offered));
  const results: Array<FailedTaskReopenResponse & Readonly<{ run_id: string }>> = [];
  for (const runId of reopenAllCandidates(page, input.code)) {
    const operationId = randomUUID();
    const pressed = await reopenFailedTask({ context: input.context, tokenHash: input.tokenHash, runId, operationId, offered: input.offered,
      now: input.now, alert: () => input.alert(runId, operationId), bulk: true }, ports);
    results.push(Object.freeze({ ...pressed, run_id: runId }));
    if (pressed.outcome === "BULK_FULL") break;
  }
  return Object.freeze(results);
}

/**
 * The presses waiting for room: each re-opened once its person's month and the site's day have room, with the same checks as the press
 * (the database's under the debate's lock, the API's rule on its stop here: a stop no longer ours drops it). Returns how many re-opened.
 */
export async function drainWaitingReopens(ports: Readonly<{ repository: Pick<PostgresWaitingReopenRepository, "readWaiting" | "take" | "drop">;
  room?: FailedTaskRoom; handover?: RunHandoverPort; wake?: ContinuedRunWake; now?: () => Date; log?: (line: string) => void }>): Promise<number> {
  let reopened = 0;
  for (const waiting of await ports.repository.readWaiting(20)) {
    const facts = waiting.facts;
    if (facts.terminal_reason === null || facts.owner_ref === null) continue;
    const setAside = stopIsSetAside(facts.terminal_reason);
    const moving = setAside && ports.handover !== undefined ? await ports.handover.destinationOf(waiting.run_id) : null;
    if (reopenRefusalOf(facts, moving !== null) === "NOT_OURS") {
      await ports.repository.drop(waiting.run_id, waiting.press_no);
      continue;
    }
    const now = (ports.now ?? (() => new Date()))();
    if (ports.room !== undefined && (!(await ports.room.siteDayHasRoom(now)) || !(await ports.room.personHasRoom(facts.owner_ref, now)))) continue;
    const destination = setAside ? moving : ports.handover === undefined ? null : await ports.handover.destinationOf(waiting.run_id);
    const taken = await ports.repository.take(waiting.run_id, waiting.press_no, facts.terminal_reason, destination);
    if (taken.outcome === "REOPENED") {
      reopened += 1;
      await wakeRun(waiting.run_id, ports);
    }
  }
  return reopened;
}

/** The first frame of a failure's place in our program, or a dash. */
const firstFrame = (place: string) => place.split("\n")[0]?.trim() || "-";
const orDash = (value: string | null) => value === null || value.trim() === "" ? "-" : value;

/**
 * Where a claimed failure's debate or dig stands when its email is written: still failed; on its first failure's own automatic retry
 * (its work item never re-opened since); running again (after its person's Continue or a team Reopen); finished; or deleted (gone, or
 * its texts being erased: what the team's list reads as GONE).
 */
export type RunFailureStandsNow = "FAILED" | "RETRYING" | "RUNNING" | "FINISHED" | "DELETED";

export function runFailureStandsNow(claim: RunFailureMailClaim): RunFailureStandsNow {
  const facts = claim.facts;
  if (facts === null || facts.erased || !facts.content_live) return "DELETED";
  if (facts.state === "DONE") return "FINISHED";
  if (facts.state === "FAILED") return "FAILED";
  return claim.outcome === "PARKED" && claim.work_item_id === facts.work_item_id && !facts.reopened ? "RETRYING" : "RUNNING";
}

/**
 * The support email's params for one claimed failure: ids, codes, the place's first frame and the team page's link; never the person.
 * The ids and codes are the failure's own; every other line says what is true when the email is written. Only while the debate or dig
 * is failed now: "marked failed", whether its person can still press Continue, and until when its texts are kept. Otherwise one plain
 * line: it is being tried again by itself, it is running again, it has since finished, or it has since been deleted. A debate whose
 * set-up failed (RUN_SETUP_FAILED:…) can be neither continued nor reopened, so it says that instead of the Continue or Reopen line.
 */
export function runFailureMailParams(claim: RunFailureMailClaim, publicAppUrl: string): Readonly<Record<string, string>> {
  const team = new URL("/admin/team", publicAppUrl);
  team.searchParams.set("tab", "problems");
  const now = runFailureStandsNow(claim);
  const failedNow = now === "FAILED";
  const used = Math.min(Math.max(claim.facts?.failed_continues ?? 0, 0), 2);
  const kept = failedNow && claim.facts?.texts_kept_until != null ? claim.facts.texts_kept_until : null;
  const notStarted = runSetupKindOf(claim.code) !== null;
  const flag = (on: boolean) => on ? "true" : "false";
  return Object.freeze({
    kind: claim.facts?.dig === true ? "dig" : "debate",
    code: claim.code,
    runId: claim.run_id,
    workItemId: claim.work_item_id,
    failureNo: String(claim.failure_no),
    step: orDash(claim.step),
    path: orDash(claim.path_ref),
    callSite: orDash(claim.call_site_key),
    firstFrame: firstFrame(claim.place),
    used: String(used),
    teamUrl: team.toString(),
    failedNow: flag(failedNow),
    retrying: flag(now === "RETRYING"),
    runningAgain: flag(now === "RUNNING"),
    sinceFinished: flag(now === "FINISHED"),
    sinceDeleted: flag(now === "DELETED"),
    canContinue: flag(failedNow && !notStarted && used < 2),
    waitsForReopen: flag(failedNow && !notStarted && used >= 2),
    notStarted: flag(failedNow && notStarted),
    ...(kept === null ? {} : { keptUntil: kept })
  });
}

/**
 * The codes the database's restatement of the API's rule (0257's core.run_stop_is_ours) reads as not ours: the walls and the path lists
 * refused for good, the two lists ./run-continue.ts's stopIsOurs reads. A set-aside and a setup that did not finish it reads by their form;
 * 0267's core.run_stop_told_to_support is also handed RUN_SETUP_FAULTS, the set-up codes the support mailbox is told of.
 */
export const RUN_STOP_CODES_NOT_OURS: readonly string[] = Object.freeze([...RUN_STOPS_NOT_OURS, ...RUN_PATH_SET_REFUSALS]);

/**
 * One pass of the support email: each failure of ours claimed (the claim counts as a try, at most 20 claims a UTC day), sent to the
 * team's support mailbox (LATE_WORK_NOTICE_TO) through the site's own mail program, in the late-work notices' class, and marked. The
 * newest failure goes first; one that could not be sent waits 2, 4, 8 … minutes before its next try, and one still waiting after 7
 * days is never sent. A stop the support mailbox is not told of (stopToldToSupport: a stop that is not ours by stopIsOurs, unless it is a
 * set-up failure that is a fault of ours) is never mailed. Never rejects for one mail. Returns how many went.
 */
export async function drainRunFailureMail(input: Readonly<{ repository: Pick<PostgresRunFailureMailRepository, "claim" | "complete">;
  mail: Pick<TemplatedMailChannel, "sendTemplated">; publicAppUrl: string; to: string }>): Promise<number> {
  let sent = 0;
  for (const claim of await input.repository.claim(20, RUN_STOP_CODES_NOT_OURS, RUN_SETUP_FAULTS)) {
    if (!stopToldToSupport(claim.code) || claim.outcome === "NOT_RECORDED") {
      await input.repository.complete(claim, "SKIPPED").catch(() => undefined);
      continue;
    }
    let ok = false;
    try {
      await input.mail.sendTemplated({ to: input.to, templateId: "RUN_FAILURE_NOTICE", locale: "en",
        params: runFailureMailParams(claim, input.publicAppUrl), messageId: randomUUID() });
      ok = true;
      sent += 1;
    } catch {
      console.error(`[RUN_FAILURE_MAIL_FAILED] run=${claim.run_id} failure=${String(claim.failure_no)}`);
    }
    await input.repository.complete(claim, ok ? "SENT" : "NOT_SENT").catch(() => undefined);
  }
  return sent;
}

/** The person's email's params: the link to the debate's page (a dig's leads to the debate it belongs to). The ended email takes the same. */
export function finishedMailParams(input: Readonly<{ appUrl: string; debateRunId: string; dig: boolean }>): Record<string, string> {
  return { debateUrl: new URL(`/debates/${encodeURIComponent(input.debateRunId)}`, input.appUrl).toString(), dig: input.dig ? "true" : "false" };
}

/** Why a debate or dig that waited could not start, as its email says it: the template's flags by set-up code. Any other code: a problem on our side. */
const NOT_STARTED_REASONS: Readonly<Partial<Record<RunSetupCode, string>>> = Object.freeze({
  PLAN_CHANGED: "planEnded", CHOICE_UNAVAILABLE: "choiceGone", FUNDING_ENDED: "fundingEnded",
  PUBLIC_DIG_UNDER_REVIEW: "underReview", PUBLIC_DIG_NOT_PUBLIC: "notPublic", PUBLIC_DIG_PARENT_GONE: "digGone"
});

/** Migration 0300: the params of the email that it could not start. */
export function notStartedMailParams(input: Readonly<{ appUrl: string; debateRunId: string; dig: boolean; code: string }>): Record<string, string> {
  const why = NOT_STARTED_REASONS[input.code as RunSetupCode];
  return { ...finishedMailParams(input), ...Object.fromEntries(Object.values(NOT_STARTED_REASONS).map((flag) => [flag, flag === why ? "true" : "false"])) };
}

export type FinishedMailPorts = Readonly<{
  repository: Pick<PostgresFinishedMailSweepRepository, "claim" | "read" | "complete">
    & Partial<Pick<PostgresFinishedMailSweepRepository, "claimEnded" | "claimUnstarted">>;
  users: Pick<ReadableUserDekStore, "load">;
  channel: Pick<TemplatedMailChannel, "sendTemplated">;
  /** The site's public address (https), the link's origin. */
  appUrl: string;
  log?: (line: string) => void;
}>;

/**
 * THE EMAIL WHEN IT HAS FINISHED (migration 0257), built as the report's (./report-mail.ts): each tick whose debate's or dig's newest
 * work item is DONE is claimed, mailed once to the account's own sign-in address (an account that is not active gets nothing) in the
 * language of the page where it was ticked, and settled. A send that fails waits 2, 4, 8 … minutes and is given up after eight tries.
 * A debate that fails again sends nothing: the tick waits. No word of the debate is in the mail. Logs carry fixed codes only.
 * Migration 0261 (`kind` ENDED): the same, for each tick whose debate or dig was ended, with the email that it cannot be continued.
 * Migration 0300 (`kind` NOT_STARTED): the same, for each tick whose debate or dig was closed while it waited, with why it could not start.
 */
export class FinishedMailReconciler {
  constructor(private readonly ports: FinishedMailPorts, private readonly kind: "FINISHED" | "ENDED" | "NOT_STARTED" = "FINISHED") {}

  async reconcile(limit = 10): Promise<number> {
    const log = this.ports.log ?? console.error;
    let sent = 0;
    const claims: readonly (FinishedMailClaim | UnstartedMailClaim)[] = this.kind === "FINISHED" ? await this.ports.repository.claim(limit)
      : (this.kind === "ENDED" ? await this.ports.repository.claimEnded?.(limit) : await this.ports.repository.claimUnstarted?.(limit)) ?? [];
    for (const claim of claims) {
      let outcome: FinishedMailOutcome;
      try { outcome = await this.send(claim); } catch { outcome = "RETRY"; }
      try {
        const settled = await this.ports.repository.complete(claim, outcome);
        if (settled === "SENT") sent += 1;
        if (settled === "GAVE_UP") log("[FINISHED_MAIL_GAVE_UP]");
      } catch { log("[FINISHED_MAIL_COMPLETE_FAILED]"); }
    }
    return sent;
  }

  private async send(claim: FinishedMailClaim | UnstartedMailClaim): Promise<FinishedMailOutcome> {
    const wish = await this.ports.repository.read(claim);
    if (wish === null) return "DROPPED";
    let dek: Buffer | undefined, plain: Buffer | undefined;
    try {
      dek = await this.ports.users.load(wish.userId);
      plain = decrypt(dek, wish.emailCiphertext as CryptoEnvelope, ["identity", "user.email_ciphertext", wish.userId, "run:none", wish.userId, `user-dek:${wish.userId}`, "1"]);
      const recipient = plain.toString("utf8");
      if (!isSingleDeliverableRecipient(recipient)) return "DROPPED";
      const about = { appUrl: this.ports.appUrl, debateRunId: wish.debateRunId, dig: wish.dig };
      await this.ports.channel.sendTemplated({ to: recipient, locale: wish.mailLocale, messageId: claim.wishId,
        ...("code" in claim ? { templateId: "RUN_NOT_STARTED" as const, params: notStartedMailParams({ ...about, dig: claim.isDig, code: claim.code }) }
          : { templateId: this.kind === "FINISHED" ? "RUN_FINISHED" as const : "RUN_ENDED" as const, params: finishedMailParams(about) }) });
      return "SENT";
    } finally {
      plain?.fill(0);
      dek?.fill(0);
    }
  }
}

/** The twelve months' retire, at most this many rows of each kind a pass. */
const RETIRE_LIMIT = 500;
const SWEEP_EVERY_MS = 60_000;
/** The retire runs once an hour: failure rows are many fewer than a minute's work. */
const RETIRE_EVERY_PASSES = 60;

export type FailedTaskSweepInputs = Readonly<{
  waiting: Parameters<typeof drainWaitingReopens>[0];
  finished: FinishedMailReconciler;
  /** 0261: the waits that end by themselves, each pass before the retire; absent, none end by themselves. */
  ends?: Parameters<typeof endWaitingRuns>[0];
  /** 0261: the email that it cannot be continued (a FinishedMailReconciler of kind ENDED); absent, none is sent. */
  endedMail?: FinishedMailReconciler;
  /**
   * 0300: the email that it could not start (kind NOT_STARTED); absent, none is sent. Before the finished email, for it takes the ticks along with
   * the debates that were admitted again.
   */
  unstartedMail?: FinishedMailReconciler;
  /** The support email; absent without a support mailbox (LATE_WORK_NOTICE_TO): nothing is sent, the team page still lists the failure. */
  support?: Parameters<typeof drainRunFailureMail>[0];
  retire: Pick<PostgresRunFailureMailRepository, "retire">;
  everyMs?: number;
}>;

/**
 * One pass of every sweep; each one's failure stays its own. The waits that end by themselves end before the retire (so none loses its
 * failure records still waiting) and before the ended email (so its tick is answered in the same pass).
 */
export async function sweepFailedTasksOnce(inputs: FailedTaskSweepInputs, pass: number): Promise<void> {
  await drainWaitingReopens(inputs.waiting).catch(() => { console.error("[FAILED_RUN_REOPEN_SWEEP_FAILED]"); });
  if (inputs.ends !== undefined) await endWaitingRuns(inputs.ends).catch(() => { console.error("[FAILED_RUN_END_SWEEP_FAILED]"); });
  if (inputs.unstartedMail !== undefined) await inputs.unstartedMail.reconcile().catch(() => { console.error("[NOT_STARTED_MAIL_SWEEP_FAILED]"); });
  await inputs.finished.reconcile().catch(() => { console.error("[FINISHED_MAIL_SWEEP_FAILED]"); });
  if (inputs.endedMail !== undefined) await inputs.endedMail.reconcile().catch(() => { console.error("[ENDED_MAIL_SWEEP_FAILED]"); });
  if (inputs.support !== undefined) await drainRunFailureMail(inputs.support).catch(() => { console.error("[RUN_FAILURE_MAIL_SWEEP_FAILED]"); });
  if (pass % RETIRE_EVERY_PASSES === 0) await inputs.retire.retire(RETIRE_LIMIT).catch(() => { console.error("[RUN_FAILURE_RETIRE_FAILED]"); });
}

/** The sweeps claim and change rows, so they run only while this process's release is current (`gate`), as the late-work mail does. */
export function startFailedTaskSweeps(inputs: FailedTaskSweepInputs, gate: ReleaseGate): NodeJS.Timeout {
  let active = false;
  let pass = 0;
  return gatedInterval(gate, () => {
    if (active) return;
    active = true;
    void sweepFailedTasksOnce(inputs, pass++).catch(() => undefined).finally(() => { active = false; });
  }, inputs.everyMs ?? SWEEP_EVERY_MS);
}
