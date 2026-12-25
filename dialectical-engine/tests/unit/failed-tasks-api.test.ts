// Failed debates and digs, and Reopen (migration 0257), on the API's side: the states the Team page shows, the press (the API's rule on
// the stop, the room for the debate's own person, the alert asked for only when a press would do something), the sweep of presses
// waiting for room, the support email of each failure, and the person's "it has finished" mail. The database's half is
// tests/integration/failed-tasks-0257.test.ts.
import { describe, expect, it, vi } from "vitest";
import type { FailedRunFactsWithOwner, FailedRunReopened, FailedTaskListed, RunFailureMailClaim, SkippedTurnListed, WaitingReopen } from "@debateai/db";
import { FailedTasksPageSchema } from "@debateai/contract";
import { renderMail as renderTemplatedMail } from "@debateai/mail-templates";
import en from "../../packages/mail-templates/messages/en/mail.json" with { type: "json" };
import ro from "../../packages/mail-templates/messages/ro/mail.json" with { type: "json" };
import { setTeamAlarmSink, type TeamAlarmFact } from "@debateai/kernel";
import {
  FAILED_RUN_ENDED_BY_ITSELF, FinishedMailReconciler, RUN_STOP_CODES_NOT_OURS, drainRunFailureMail, drainWaitingReopens, endFailedTask, endWaitingRuns,
  failedTaskStateOf, failedTasksPageOf, finishedMailParams, notStartedMailParams, reopenAllCandidates, reopenAllWithCode, reopenFailedTask, runFailureMailParams,
  heldSetupMailKeys, mailSkippedReasonShown, mailStateShown, runFailureStandsNow, storedCodeOf, sweepFailedTasksOnce, type FailedTaskRoom
} from "../../apps/api/src/failed-tasks.js";
import { RUN_SETUP_FAULTS } from "../../apps/api/src/run-continue.js";

const RUN = "11111111-1111-4111-8111-111111111111";
type MailLines = readonly [subject: keyof typeof ro, ...lines: (keyof typeof ro)[]];
/** This debate's mail, or its dig's, in one language: every line named is there in that language's own catalogue's words, with the way to the
 *  debate; the other language's lines, and the words given, are not. */
function expectOwnWords(locale: "en" | "ro", template: "RUN_FINISHED" | "RUN_ENDED", dig: boolean, keys: MailLines, never: readonly string[] = []): void {
  const [own, other] = locale === "ro" ? [ro, en] : [en, ro];
  const mail = renderTemplatedMail(template, locale, finishedMailParams({ appUrl: "https://dezbatere.ro", debateRunId: RUN, dig }));
  expect(mail.subject).toBe(own[keys[0]]);
  for (const key of keys.slice(1)) expect(mail.text, key).toContain(own[key]);
  expect(mail.text).toContain(`https://dezbatere.ro/debates/${RUN}`);
  for (const line of [...keys.map((key) => other[key]), ...never]) expect(`${mail.subject}\n${mail.text}`).not.toContain(line);
}
const ITEM = "22222222-2222-4222-8222-222222222222";
const STAFF = "33333333-3333-4333-8333-333333333333";
const OWNER = "44444444-4444-4444-8444-444444444444";
const REASON = "RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED";

const failure = (failureNo: number, outcome: "PARKED" | "FAILED", at: string, code = "PROVIDER_PAGE_TEXT_UNPLACED") => ({
  failure_no: failureNo, work_item_id: ITEM, failed_at: at, outcome, code, step: "ARGUING", path_ref: "b1", call_site_key: "JUDGE",
  place: "packages/providers/src/sent-form.ts:120 unplaced\napps/runner/src/index.ts:10 run", mail_state: "SENT" as const, mail_skipped_reason: null
});
function facts(extra: Partial<FailedRunFactsWithOwner> = {}): FailedRunFactsWithOwner {
  return { run_id: RUN, owner_ref: OWNER, debate_run_id: RUN, dig: false, erased: false, account: "ACTIVE", work_item_id: ITEM, state: "FAILED",
    terminal_reason: REASON, failed_at: "2026-12-10T10:00:00.000Z", texts_kept_until: "2027-01-09T10:00:00.000Z", content_live: true, waived: false,
    settled: false, paused: false, reopened: true, failed_continues: 2, team_presses: 0, reopens: [], finished_mail: false, ...extra };
}
function listed(extra: Partial<FailedTaskListed> = {}): FailedTaskListed {
  const { owner_ref: _owner, ...rest } = facts();
  void _owner;
  return { ...rest, newest_failure_at: "2026-12-10T10:00:00.000Z",
    failures: [failure(4, "FAILED", "2026-12-10T10:00:00.000Z"), failure(1, "PARKED", "2026-12-09T10:00:00.000Z")], ...extra };
}
const press = (extra: Partial<FailedTaskListed["reopens"][number]> = {}) => ({ press_no: 1, work_item_id: ITEM, pressed_at: "2026-12-11T10:00:00.000Z",
  staff_id: STAFF, state: "REOPENED" as const, reopen_no: 3, reopened_at: "2026-12-11T10:00:00.000Z", room_expected_at: null, dropped_reason: null, ...extra });

describe("the list: where each debate or dig stands, and whether Reopen is offered", () => {
  it("names every state the Team page shows", () => {
    const state = (item: FailedTaskListed) => failedTaskStateOf(item, true);
    expect(state(listed())).toEqual({ state: "WAITING_FOR_REOPEN", why: null, mayReopen: true });
    // While its person may still press Continue, no Reopen: a team Reopen that failed would use up one of theirs.
    expect(state(listed({ failed_continues: 1 }))).toEqual({ state: "CAN_CONTINUE", why: null, mayReopen: false });
    expect(state(listed({ failed_continues: 0, reopens: [press()] }))).toEqual({ state: "CAN_CONTINUE", why: null, mayReopen: false });
    expect(state(listed({ state: "OPEN", terminal_reason: null, failures: [failure(1, "PARKED", "2026-12-10T10:00:00.000Z")] })))
      .toMatchObject({ state: "RETRYING", mayReopen: false });
    expect(state(listed({ state: "OPEN", terminal_reason: null, reopens: [press()] }))).toMatchObject({ state: "RUNNING_AFTER_REOPEN" });
    expect(state(listed({ state: "OPEN", terminal_reason: null }))).toMatchObject({ state: "RUNNING_AFTER_CONTINUE" });
    expect(state(listed({ state: "DONE", terminal_reason: null, reopens: [press()] }))).toMatchObject({ state: "FINISHED_AFTER_REOPEN", mayReopen: false });
    expect(state(listed({ state: "DONE", terminal_reason: null }))).toMatchObject({ state: "FINISHED" });
    expect(state(listed({ reopens: [press({ state: "WAITING", reopen_no: null, reopened_at: null, room_expected_at: "2027-01-01T00:00:00.000Z" })] })))
      .toMatchObject({ state: "WAITING_FOR_ROOM", mayReopen: false });
    expect(state(listed({ reopens: [press()], newest_failure_at: "2026-12-12T10:00:00.000Z" }))).toEqual({ state: "FAILED_AGAIN_AFTER_REOPEN", why: null, mayReopen: true });
    expect(state(listed({ erased: true }))).toEqual({ state: "DELETED", why: "GONE", mayReopen: false });
    expect(state(listed({ terminal_reason: "PERSON_ALLOWANCE_REACHED" }))).toEqual({ state: "NOT_OURS", why: "NOT_OURS", mayReopen: false });
    expect(state(listed({ account: "CLOSING" }))).toEqual({ state: "NOT_CONTINUABLE", why: "ACCOUNT", mayReopen: false });
    expect(state(listed({ content_live: false }))).toEqual({ state: "NOT_CONTINUABLE", why: "GONE", mayReopen: false });
    expect(state(listed({ paused: true }))).toEqual({ state: "NOT_CONTINUABLE", why: "NOT_CONTINUABLE", mayReopen: false });
    // Five team Reopens used, or a reader who may not press: no button.
    expect(state(listed({ team_presses: 5 }))).toMatchObject({ state: "WAITING_FOR_REOPEN", mayReopen: false });
    expect(failedTaskStateOf(listed(), false)).toMatchObject({ mayReopen: false });
  });

  it("\"Reopen all with this code\" counts only debates waiting for the team, never one whose person can still press Continue; at most 20, oldest first", () => {
    const items = Array.from({ length: 25 }, (_, index) => listed({ run_id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      newest_failure_at: new Date(Date.UTC(2026, 11, 1, 0, 0, index)).toISOString() }));
    const page = failedTasksPageOf({ items: [...items, listed({ run_id: RUN, failed_continues: 1 }),
      listed({ run_id: "99999999-9999-4999-8999-999999999999", failures: [failure(2, "FAILED", "2026-12-10T10:00:00.000Z", "OTHER_CODE")] })], may_press: true });
    expect(page.codes).toEqual([{ code: "PROVIDER_PAGE_TEXT_UNPLACED", count: 25 }, { code: "OTHER_CODE", count: 1 }]);
    const picked = reopenAllCandidates(page, "PROVIDER_PAGE_TEXT_UNPLACED");
    expect(picked).toHaveLength(20);
    expect(picked[0]).toBe(items[0]!.run_id);
    expect(picked).not.toContain(RUN);
    // Ids and codes only: the page never carries the owner.
    expect(JSON.stringify(page)).not.toContain(OWNER);
  });
});

function reopenPorts(read: FailedRunFactsWithOwner | null, pressed: FailedRunReopened = { outcome: "REOPENED", press_no: 1, reopen_no: 3, why: null },
  room?: Partial<FailedTaskRoom>) {
  const reopen = vi.fn(async (_input: Record<string, unknown>) => pressed);
  const wake = vi.fn(async () => undefined);
  const destinationOf = vi.fn(async () => null as { releaseKey: string; registerVersion: number } | null);
  return { reopen, wake, destinationOf, ports: {
    repository: { readReopenFacts: async () => read, reopen } as never,
    handover: { destinationOf, resumeInRelease: async () => "RECORDED" as const },
    wake: { wake },
    ...(room === undefined ? {} : { room: { personHasRoom: async () => true, personRoomBackAt: async () => null, siteDayHasRoom: async () => true, ...room } })
  } };
}
const pressInput = (alert = vi.fn(async () => ({ alert: true }))) => ({ context: { staffId: STAFF, userId: STAFF } as never, tokenHash: "sha256:x", runId: RUN,
  operationId: "55555555-5555-4555-8555-555555555555", offered: true, now: new Date("2026-12-12T10:00:00Z"), alert });

describe("Reopen: one press", () => {
  it("re-opens under the reason it judged, without the person's limit of two, and wakes the runner; the alert is asked for once", async () => {
    const { reopen, wake, ports } = reopenPorts(facts({ failed_continues: 7 }), undefined, {});
    const alert = vi.fn(async () => ({ alert: true }));
    expect(await reopenFailedTask(pressInput(alert), ports)).toEqual({ outcome: "STARTED", why: null, room_expected_at: null });
    expect(reopen).toHaveBeenCalledWith(expect.objectContaining({ runId: RUN, seenReason: REASON, wait: false, roomExpectedAt: null, destination: null,
      alert: { alert: true } }));
    expect(alert).toHaveBeenCalledTimes(1);
    expect(wake).toHaveBeenCalledWith(RUN);
  });

  it("every other condition of Continue is asked first, and a refusal asks no alert and presses nothing", async () => {
    for (const [read, outcome] of [
      [null, { outcome: "NOT_FAILED", why: null }],
      [facts({ state: "DONE", terminal_reason: null }), { outcome: "NOT_FAILED", why: null }],
      [facts({ state: "OPEN", terminal_reason: null }), { outcome: "ALREADY_RUNNING", why: null }],
      [facts({ reopens: [press({ state: "WAITING", reopen_no: null, reopened_at: null })] }), { outcome: "ALREADY_RUNNING", why: null }],
      [facts({ terminal_reason: "INTERNAL_FUNDING_UNAVAILABLE" }), { outcome: "NOT_CONTINUABLE", why: "NOT_OURS" }],
      [facts({ terminal_reason: "PATHS_SET_MISSING" }), { outcome: "NOT_CONTINUABLE", why: "NOT_OURS" }],
      [facts({ terminal_reason: "RUN_SET_ASIDE:BACKSTOP" }), { outcome: "NOT_CONTINUABLE", why: "NOT_OURS" }],
      [facts({ erased: true }), { outcome: "NOT_CONTINUABLE", why: "GONE" }],
      [facts({ account: "CLOSED" }), { outcome: "NOT_CONTINUABLE", why: "ACCOUNT" }],
      [facts({ settled: true }), { outcome: "NOT_CONTINUABLE", why: "NOT_CONTINUABLE" }],
      [facts({ team_presses: 5 }), { outcome: "USED_UP", why: null }],
      [facts({ failed_continues: 0 }), { outcome: "CAN_CONTINUE", why: null }],
      [facts({ failed_continues: 1, reopens: [press()] }), { outcome: "CAN_CONTINUE", why: null }]
    ] as const) {
      const { reopen, ports } = reopenPorts(read);
      const alert = vi.fn(async () => ({ alert: true }));
      expect(await reopenFailedTask(pressInput(alert), ports), JSON.stringify(read)).toMatchObject(outcome);
      expect(reopen).not.toHaveBeenCalled();
      expect(alert).not.toHaveBeenCalled();
    }
  });

  it("an upload's set-aside re-opens only where it moves to this release, as Continue", async () => {
    const { reopen, destinationOf, ports } = reopenPorts(facts({ terminal_reason: "RUN_SET_ASIDE:BACKSTOP" }));
    destinationOf.mockResolvedValue({ releaseKey: "r49-abcdefabcdef", registerVersion: 48 });
    expect((await reopenFailedTask(pressInput(), ports)).outcome).toBe("STARTED");
    expect(reopen).toHaveBeenCalledWith(expect.objectContaining({ destination: { releaseKey: "r49-abcdefabcdef", registerVersion: 48 } }));
  });

  it("one company left at the first pickup: never reopened, not even where the hand-over would move it to a newer release", async () => {
    for (const reason of ["RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP", "RUNNER_EXECUTION_FAILED:RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP"]) {
      const { reopen, destinationOf, ports } = reopenPorts(facts({ terminal_reason: reason, failed_continues: 2 }));
      destinationOf.mockResolvedValue({ releaseKey: "r49-abcdefabcdef", registerVersion: 48 });
      const alert = vi.fn(async () => ({ alert: true }));
      expect(await reopenFailedTask(pressInput(alert), ports), reason).toEqual({ outcome: "NOT_CONTINUABLE", why: "NOT_OURS", room_expected_at: null });
      expect(reopen, reason).not.toHaveBeenCalled();
      expect(alert, reason).not.toHaveBeenCalled();
      // The list offers no Reopen for it either.
      expect(failedTaskStateOf(listed({ terminal_reason: reason, failed_continues: 2 }), true), reason)
        .toEqual({ state: "NOT_OURS", why: "NOT_OURS", mayReopen: false });
    }
    // A press already waiting for room under such a reason is dropped, never re-opened.
    const take = vi.fn(async () => ({ outcome: "REOPENED" as const, why: null }));
    const drop = vi.fn(async () => "DROPPED" as const);
    await drainWaitingReopens({ repository: { readWaiting: async () => [{ run_id: RUN, press_no: 1,
      facts: facts({ terminal_reason: "RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP", failed_continues: 2 }) }], take, drop },
    handover: { destinationOf: async () => ({ releaseKey: "r49-abcdefabcdef", registerVersion: 48 }), resumeInRelease: async () => "RECORDED" as const } });
    expect(take).not.toHaveBeenCalled();
    expect(drop).toHaveBeenCalledWith(RUN, 1);
  });

  it("the site's day full: refused; its person's month full: it waits, with the day it is expected back", async () => {
    const day = reopenPorts(facts(), undefined, { siteDayHasRoom: async () => false });
    expect(await reopenFailedTask(pressInput(), day.ports)).toEqual({ outcome: "DAY_LIMIT", why: null, room_expected_at: null });
    expect(day.reopen).not.toHaveBeenCalled();
    const back = new Date("2027-01-01T00:00:00.000Z");
    const month = reopenPorts(facts(), { outcome: "WAITING", press_no: 1, reopen_no: null, why: null },
      { personHasRoom: async () => false, personRoomBackAt: async () => back });
    expect(await reopenFailedTask(pressInput(), month.ports)).toEqual({ outcome: "WAITING_FOR_ROOM", why: null, room_expected_at: back.toISOString() });
    expect(month.reopen).toHaveBeenCalledWith(expect.objectContaining({ wait: true, roomExpectedAt: back }));
    expect(month.wake).not.toHaveBeenCalled();
  });

  it("the database's own answers are named; a wake that fails is only logged", async () => {
    for (const [pressed, outcome] of [["RUNNING", "ALREADY_RUNNING"], ["ALREADY", "ALREADY_RUNNING"], ["NOT_FAILED", "NOT_FAILED"], ["CHANGED", "CHANGED"],
      ["USED_UP", "USED_UP"], ["SWITCHING", "SWITCHING"], ["CAN_CONTINUE", "CAN_CONTINUE"], ["BULK_FULL", "BULK_FULL"]] as const) {
      const { ports } = reopenPorts(facts(), { outcome: pressed, press_no: null, reopen_no: null, why: null });
      expect((await reopenFailedTask(pressInput(), ports)).outcome).toBe(outcome);
    }
    const { wake, ports } = reopenPorts(facts());
    wake.mockRejectedValue(Object.assign(new Error("down"), { code: "DISPATCH_DOWN" }));
    const lines: string[] = [];
    expect((await reopenFailedTask(pressInput(), { ...ports, log: (line: string) => { lines.push(line); } })).outcome).toBe("STARTED");
    expect(lines.map((line) => JSON.parse(line))).toEqual([{ kind: "DEBATEAI_FAILED_RUN_REOPEN_WAKE", event: "WAKE_FAILED", code: "DISPATCH_DOWN" }]);
  });
});

describe("Reopen all with this code", () => {
  it("presses each waiting debate with the code as its own press, marked as one of the bulk's, and stops at the database's first BULK_FULL", async () => {
    const runs = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000003"];
    const items = runs.map((run, index) => listed({ run_id: run, newest_failure_at: new Date(Date.UTC(2026, 11, 1, 0, 0, index)).toISOString() }));
    const answers: FailedRunReopened[] = [{ outcome: "REOPENED", press_no: 1, reopen_no: 3, why: null }, { outcome: "BULK_FULL", press_no: null, reopen_no: null, why: null }];
    const reopen = vi.fn(async (_input: Record<string, unknown>) => answers.shift() ?? answers[0]!);
    const results = await reopenAllWithCode({ context: { staffId: STAFF, userId: STAFF } as never, tokenHash: "sha256:x", code: "PROVIDER_PAGE_TEXT_UNPLACED",
      offered: true, now: new Date("2026-12-12T10:00:00Z"), alert: async () => ({ alert: true }) }, {
      repository: { readList: async () => ({ items, may_press: true }), readReopenFacts: async (_c: unknown, _t: string, run: string) => facts({ run_id: run }), reopen } as never,
      wake: { wake: async () => undefined } });
    expect(results.map((result) => [result.run_id, result.outcome])).toEqual([[runs[0], "STARTED"], [runs[1], "BULK_FULL"]]);
    expect(reopen.mock.calls.map(([input]) => input.bulk)).toEqual([true, true]);
  });
});

describe("the presses waiting for room", () => {
  const waiting = (extra: Partial<FailedRunFactsWithOwner> = {}): WaitingReopen => ({ run_id: RUN, press_no: 1, facts: facts(extra) });
  it("each is re-opened once its person's month and the site's day have room, then woken; a stop no longer ours is dropped", async () => {
    const take = vi.fn(async () => ({ outcome: "REOPENED" as const, why: null }));
    const drop = vi.fn(async () => "DROPPED" as const);
    const wake = vi.fn(async () => undefined);
    let room = false;
    const ports = { repository: { readWaiting: async () => [waiting(), waiting({ run_id: ITEM, terminal_reason: "PERSON_ALLOWANCE_REACHED" })].map((entry, index) =>
      index === 1 ? { ...entry, run_id: ITEM } : entry), take, drop }, wake: { wake },
    room: { personHasRoom: async () => room, personRoomBackAt: async () => null, siteDayHasRoom: async () => true } };
    expect(await drainWaitingReopens(ports)).toBe(0);
    expect(take).not.toHaveBeenCalled();
    expect(drop).toHaveBeenCalledWith(ITEM, 1);
    room = true;
    expect(await drainWaitingReopens(ports)).toBe(1);
    expect(take).toHaveBeenCalledWith(RUN, 1, REASON, null);
    expect(wake).toHaveBeenCalledWith(RUN);
  });
});

describe("one support email per failure", () => {
  const claim = (extra: Partial<RunFailureMailClaim> = {}): RunFailureMailClaim => ({ run_id: RUN, failure_no: 2, claim: "c", work_item_id: ITEM,
    failed_at: "2026-12-10T10:00:00.000Z", outcome: "FAILED", code: "PROVIDER_PAGE_TEXT_UNPLACED", step: "ARGUING", path_ref: "b1", call_site_key: "JUDGE",
    place: "packages/providers/src/sent-form.ts:120 unplaced\napps/runner/src/index.ts:10 run", facts: listed(), ...extra });

  it("says what and where in ids and codes; a first failure says it is tried again; a FAILED one whether Continue is still offered", () => {
    const failed = runFailureMailParams(claim(), "https://dezbatere.ro");
    expect(failed).toMatchObject({ kind: "debate", code: "PROVIDER_PAGE_TEXT_UNPLACED", runId: RUN, workItemId: ITEM, failureNo: "2", step: "ARGUING",
      path: "b1", callSite: "JUDGE", firstFrame: "packages/providers/src/sent-form.ts:120 unplaced", used: "2", failedNow: "true", retrying: "false",
      runningAgain: "false", sinceFinished: "false", sinceDeleted: "false", canContinue: "false", waitsForReopen: "true",
      keptUntil: "2027-01-09T10:00:00.000Z", teamUrl: "https://dezbatere.ro/admin/team?tab=problems" });
    const text = renderTemplatedMail("RUN_FAILURE_NOTICE", "en", failed).text;
    expect(text).toContain("A debate stopped on our side and is marked failed.");
    expect(text).toContain("Its person cannot press Continue any more. Once the cause is fixed, press Reopen on the team page: it goes on from where it stopped.");
    expect(text).toContain(`Debate: ${RUN}. Work item: ${ITEM}. Failure 2. Code: PROVIDER_PAGE_TEXT_UNPLACED. Step: ARGUING. Path: b1. Call: JUDGE. Where: packages/providers/src/sent-form.ts:120 unplaced.`);
    expect(text).toContain("Its texts are kept until");
    const parked = runFailureMailParams(claim({ outcome: "PARKED", failure_no: 1, facts: listed({ state: "OPEN", failed_continues: 0, terminal_reason: null,
      reopened: false, failed_at: null, texts_kept_until: null }) }), "https://dezbatere.ro");
    const parkedText = renderTemplatedMail("RUN_FAILURE_NOTICE", "en", parked).text;
    expect(parkedText).toContain("It is being tried again by itself.");
    expect(parkedText).not.toContain("Continue");
    expect(parkedText).not.toContain("kept until");
    const once = renderTemplatedMail("RUN_FAILURE_NOTICE", "en", runFailureMailParams(claim({ facts: listed({ failed_continues: 1, dig: true }) }), "https://dezbatere.ro"));
    expect(once.subject).toBe("A dig stopped on our side: PROVIDER_PAGE_TEXT_UNPLACED");
    expect(once.text).toContain("Its person can still press Continue (1 of 2 used).");
  });

  it("writes every line but the failure's own ids and codes from where the debate stands when the email is written", () => {
    const lines = (extra: Partial<RunFailureMailClaim>) => {
      const params = runFailureMailParams(claim(extra), "https://dezbatere.ro");
      const text = renderTemplatedMail("RUN_FAILURE_NOTICE", "en", params).text;
      expect(text).toContain(`Debate: ${RUN}. Work item: ${ITEM}. Failure ${String(extra.failure_no ?? 2)}. Code: PROVIDER_PAGE_TEXT_UNPLACED.`);
      // The subject (the text's first line) is the failure's own: "A debate stopped on our side: <code>".
      return text.split("\n").filter((line) => !line.includes(": PROVIDER_PAGE_TEXT_UNPLACED")
        && /stopped on our side|marked failed|Continue|Reopen|kept until|again|since/u.test(line));
    };
    const reopenLine = "Its person cannot press Continue any more. Once the cause is fixed, press Reopen on the team page: it goes on from where it stopped.";
    const open = { state: "OPEN" as const, terminal_reason: null, failed_at: null, texts_kept_until: null };
    // Still failed: "marked failed", the Continue line and the texts' date, whichever failure the email is for.
    expect(lines({})).toEqual(["A debate stopped on our side and is marked failed.", reopenLine, "Its texts are kept until 9 January 2027."]);
    expect(lines({ outcome: "PARKED", failure_no: 1, facts: listed({ failed_continues: 0 }) }))
      .toEqual(["A debate stopped on our side and is marked failed.", "Its person can still press Continue (0 of 2 used).", "Its texts are kept until 9 January 2027."]);
    // Finished, running again, deleted (gone, or its texts being erased): one plain line, nothing of Continue or the texts' date.
    expect(lines({ facts: listed({ ...open, state: "DONE", failed_continues: 0 }) })).toEqual(["A debate stopped on our side.", "It has since finished."]);
    expect(lines({ facts: listed({ ...open, failed_continues: 1 }) })).toEqual(["A debate stopped on our side.", "It is running again."]);
    expect(lines({ outcome: "PARKED", failure_no: 1, facts: listed({ ...open, failed_continues: 0, reopened: true }) }))
      .toEqual(["A debate stopped on our side.", "It is running again."]);
    expect(lines({ facts: listed({ erased: true }) })).toEqual(["A debate stopped on our side.", "It has since been deleted."]);
    expect(lines({ facts: listed({ content_live: false, failed_continues: 0 }) })).toEqual(["A debate stopped on our side.", "It has since been deleted."]);
    expect(lines({ facts: null })).toEqual(["A debate stopped on our side.", "It has since been deleted."]);
    expect(runFailureStandsNow(claim({ outcome: "PARKED", failure_no: 1, facts: listed({ ...open, reopened: false }) }))).toBe("RETRYING");
  });

  it("sends each claimed failure of ours once to the support mailbox, and a set-up failure that is a fault of ours; never one that is not ours", async () => {
    const complete = vi.fn(async () => "RECORDED" as const);
    const sendTemplated = vi.fn(async () => undefined);
    // stopToldToSupport: a wall, a path list refused for good, a set-up failure that is no fault and one whose code cannot tell are not
    // mailed; a set-up failure that is a fault of ours is (0267).
    const claimed = [claim(), claim({ failure_no: 3, code: "INTERNAL_FUNDING_UNAVAILABLE" }), claim({ failure_no: 4, code: "PATHS_SET_MISSING" }),
      claim({ failure_no: 5, code: "RUN_SETUP_FAILED:WORK_QUEUE" }), claim({ failure_no: 6, code: "RUN_SETUP_FAILED:PLAN_CHANGED" }),
      claim({ failure_no: 7, code: "RUN_SETUP_FAILED:MEMORY_QUESTION" })];
    const repository = { claim: vi.fn(async (_limit: number, _notOurs: readonly string[], _faults?: readonly string[]) => claimed), complete };
    expect(await drainRunFailureMail({ repository, mail: { sendTemplated }, publicAppUrl: "https://dezbatere.ro", to: "support@dezbatere.ro" })).toBe(2);
    expect(repository.claim.mock.calls[0]![1]).toEqual(RUN_STOP_CODES_NOT_OURS);
    expect(repository.claim.mock.calls[0]![2]).toEqual(RUN_SETUP_FAULTS);
    expect(RUN_STOP_CODES_NOT_OURS).toEqual(expect.arrayContaining(["PERSON_ALLOWANCE_REACHED", "PATHS_SET_MISSING"]));
    expect(sendTemplated).toHaveBeenCalledTimes(2);
    expect(sendTemplated).toHaveBeenCalledWith(expect.objectContaining({ to: "support@dezbatere.ro", templateId: "RUN_FAILURE_NOTICE", locale: "en" }));
    expect(complete.mock.calls.map((call) => (call as unknown[])[1])).toEqual(["SENT", "SKIPPED", "SKIPPED", "SENT", "SKIPPED", "SKIPPED"]);
  });

  it("a set-up failure's email says it can be neither continued nor reopened, and never offers Continue or Reopen", () => {
    for (const used of [0, 2]) {
      const params = runFailureMailParams(claim({ code: "RUN_SETUP_FAILED:WORK_QUEUE", facts: listed({ failed_continues: used }) }), "https://dezbatere.ro");
      expect(params).toMatchObject({ failedNow: "true", canContinue: "false", waitsForReopen: "false", notStarted: "true" });
      const text = renderTemplatedMail("RUN_FAILURE_NOTICE", "en", params).text;
      expect(text).toContain("A debate stopped on our side and is marked failed.");
      expect(text).toContain("It failed before any AI was asked, so it can be neither continued nor reopened.");
      expect(text).not.toMatch(/press Continue|press Reopen/u);
    }
    // Any other failure never says it.
    expect(runFailureMailParams(claim(), "https://dezbatere.ro")).toMatchObject({ notStarted: "false" });
    expect(renderTemplatedMail("RUN_FAILURE_NOTICE", "en", runFailureMailParams(claim(), "https://dezbatere.ro")).text).not.toContain("before any AI was asked");
  });

  it("the team's list says why a set-up failure had no email, by its code; every other reason as stored", () => {
    expect(mailSkippedReasonShown("RUN_SETUP_FAILED:PLAN_CHANGED", "NOT_OURS")).toBe("SETUP_NOT_A_FAULT");
    expect(mailSkippedReasonShown("RUN_SETUP_FAILED:MEMORY_QUESTION", "NOT_OURS")).toBe("SETUP_UNCLEAR");
    expect(mailSkippedReasonShown("RUN_SETUP_FAILED:A_STEP_NOBODY_LISTED", "NOT_OURS")).toBe("SETUP_UNCLEAR");
    expect(mailSkippedReasonShown("RUN_SETUP_FAILED:WORK_QUEUE", "NOT_OURS")).toBe("SETUP_OLDER_RULE");
    expect(mailSkippedReasonShown("RUN_SETUP_FAILED:WORK_QUEUE", "TOO_OLD")).toBe("TOO_OLD");
    expect(mailSkippedReasonShown("RUN_SETUP_FAILED:READMISSION", "NOT_OURS")).toBe("SETUP_STAND_IN");
    // SETUP_WAITING only for a set-up failure's queued email the day's share holds back now; every other queued one reads QUEUED.
    expect(mailStateShown("RUN_SETUP_FAILED:WORK_QUEUE", "QUEUED", true)).toBe("SETUP_WAITING");
    expect(mailStateShown("RUN_SETUP_FAILED:WORK_QUEUE", "QUEUED", false)).toBe("QUEUED");
    expect(mailStateShown("RUN_SETUP_FAILED:WORK_QUEUE", "SENT", true)).toBe("SENT");
    expect(mailStateShown("PROVIDER_PAGE_TEXT_UNPLACED", "QUEUED", true)).toBe("QUEUED");
    expect([...heldSetupMailKeys([{ run_id: RUN.toUpperCase(), failure_no: 2 }])]).toEqual([`${RUN}:2`]);
    expect(mailSkippedReasonShown("RUN_SETUP_FAILED:WORK_QUEUE", null)).toBeNull();
    expect(mailSkippedReasonShown("PERSON_ALLOWANCE_REACHED", "NOT_OURS")).toBe("NOT_OURS");
  });
});

describe("the person's \"it has finished\" mail", () => {
  it("is sent once to the account's own address, in the page's language, with the debate's link; a dig's says so and links to its debate", async () => {
    const sendTemplated = vi.fn(async () => undefined);
    const complete = vi.fn(async (_claim: unknown, outcome: "SENT" | "RETRY" | "DROPPED") => outcome);
    const users = { load: vi.fn(async () => Buffer.alloc(32, 1)) };
    const claim = { wishId: "66666666-6666-4666-8666-666666666666", claimToken: "t", attempts: 0 };
    const reconciler = new FinishedMailReconciler({ repository: { claim: async () => [claim], read: async () => null, complete }, users,
      channel: { sendTemplated }, appUrl: "https://dezbatere.ro" });
    expect(await reconciler.reconcile()).toBe(0);
    expect(complete).toHaveBeenCalledWith(claim, "DROPPED");
    expect(finishedMailParams({ appUrl: "https://dezbatere.ro", debateRunId: RUN, dig: true }))
      .toEqual({ debateUrl: `https://dezbatere.ro/debates/${RUN}`, dig: "true" });
    const mail = renderTemplatedMail("RUN_FINISHED", "en", finishedMailParams({ appUrl: "https://dezbatere.ro", debateRunId: RUN, dig: false }));
    expect(mail.subject).toBe("Your debate has finished");
    expect(mail.text).toContain("The debate you asked us about has finished.");
    expect(mail.text).toContain("Open it on the site");
    expect(mail.text).toContain("You get this email because you ticked “Email me when it has finished” on the page.");
    expectOwnWords("ro", "RUN_FINISHED", false, ["mail.runFinished.subject", "mail.runFinished.done", "mail.runFinished.read", "mail.runFinished.why"],
      ["Your debate has finished", "The debate you asked us about", "Open it on the site", "You get this email"]);
    const romanian = renderTemplatedMail("RUN_FINISHED", "ro", finishedMailParams({ appUrl: "https://dezbatere.ro", debateRunId: RUN, dig: false }));
    expect(romanian.subject).toBe("Dezbaterea dumneavoastră s-a încheiat");
    expect(renderTemplatedMail("RUN_FINISHED", "ro", finishedMailParams({ appUrl: "https://dezbatere.ro", debateRunId: RUN, dig: true })).subject)
      .toBe("Aprofundarea dumneavoastră s-a încheiat");
    expect(romanian.text).toContain("Dezbaterea despre care ne-ați cerut un e-mail s-a terminat.");
    expect(romanian.text).toContain("Deschideți pe site");
    expect(romanian.text).toContain("Primiți acest e-mail pentru că ați bifat „Trimiteți-mi un e-mail când s-a terminat” pe pagină.");
    const dig = renderTemplatedMail("RUN_FINISHED", "en", finishedMailParams({ appUrl: "https://dezbatere.ro", debateRunId: RUN, dig: true }));
    expect(dig.subject).toBe("Your dig has finished");
    expect(dig.text).toContain("The dig you asked us about has finished. What it found is on your debate's map.");
    for (const locale of ["en", "ro"] as const) {
      expectOwnWords(locale, "RUN_FINISHED", true, ["mail.runFinished.subjectDig", "mail.runFinished.digDone", "mail.runFinished.read", "mail.runFinished.why"]);
    }
  });
});

// Migration 0300: the tick of a debate or dig that waited and was closed before it started. The database's half is tests/integration/waiting-mail-0300.test.ts.
describe("the person's \"it could not start\" mail", () => {
  const mail = (code: string, dig: boolean, locale = "en") =>
    renderTemplatedMail("RUN_NOT_STARTED", locale, notStartedMailParams({ appUrl: "https://dezbatere.ro", debateRunId: RUN, dig, code }));
  it("says that it could not start, and the one reason, for a debate and for a dig", () => {
    const reasons = [["PLAN_CHANGED", "Your paid plan ended or was paused while it waited. You can start it again.", "Your paid plan ended or was paused while it waited. You can start it again."],
      ["CHOICE_UNAVAILABLE", "one of the options you chose is no longer offered", "one of the options it used is no longer offered"],
      ["FUNDING_ENDED", "The quota the team gave you for this waiting debate has ended.", "The quota the team gave you"],
      ["PUBLIC_DIG_UNDER_REVIEW", "under review", "This debate is under review, so it can't be dug for now."],
      ["PUBLIC_DIG_NOT_PUBLIC", "stopped being public", "This debate stopped being public while your dig waited. You can dig again."],
      ["PUBLIC_DIG_PARENT_GONE", "no longer on this page", "The dig you wanted to continue from is no longer on this page."],
      ["WORK_QUEUE", "Something went wrong on our side before this debate began.", "Something went wrong on our side before this dig began."]] as const;
    for (const [code, ofDebate, ofDig] of reasons) {
      for (const [dig, words, opening] of [[false, ofDebate, "Your debate could not start"], [true, ofDig, "Your dig could not start"]] as const) {
        const sent = mail(code, dig);
        expect(sent.subject, code).toBe(opening);
        expect(sent.text, code).toContain(`${opening}.`);
        expect(sent.text, code).toContain(words);
        expect(sent.text, code).toContain(`https://dezbatere.ro/debates/${RUN}`);
        // One reason, never two.
        const others = reasons.filter(([other]) => other !== code).filter(([, a, b]) => sent.text.includes(dig ? b : a));
        expect(others.map(([other]) => other), code).toEqual([]);
      }
    }
    expect(mail("PLAN_CHANGED", false, "ro").text).toContain("Dezbaterea dumneavoastră nu a putut porni.");
  });
});

// Migration 0261: the end of a debate that cannot continue, on the API's side. The database's half is tests/integration/failed-run-end-0261.test.ts.
const ENDED = { ended_at: "2026-12-12T09:00:00.000Z", ended_by: "TEAM" as const, staff_id: STAFF, reason: "NO_FIX" as const };

describe("0261: an ended debate on the Team page's list", () => {
  it("reads ENDED with its end, never offers Reopen or End again, and no longer counts for \"Reopen all\"", () => {
    expect(failedTaskStateOf(listed({ end: ENDED }), true)).toEqual({ state: "ENDED", why: null, mayReopen: false });
    const page = failedTasksPageOf({ items: [listed({ end: ENDED }), listed({ run_id: "77777777-7777-4777-8777-777777777777" })], may_press: true });
    expect(page.items[0]).toMatchObject({ state: "ENDED", may_reopen: false, may_end: false, end: ENDED });
    expect(page.items[1]).toMatchObject({ state: "WAITING_FOR_REOPEN", may_reopen: true, may_end: true, end: null });
    expect(page.items[1]!.failed_before_records).toBeUndefined();
    expect(page.codes).toEqual([{ code: "PROVIDER_PAGE_TEXT_UNPLACED", count: 1 }]);
  });

  it("offers End only where a debate waits for the team (for a Reopen or for room) and the reader may press; never an upload's set-aside", () => {
    const mayEnd = (item: FailedTaskListed, mayPress = true) => failedTasksPageOf({ items: [item], may_press: mayPress }).items[0]!.may_end;
    expect(mayEnd(listed())).toBe(true);
    expect(mayEnd(listed({ reopens: [press()], newest_failure_at: "2026-12-12T10:00:00.000Z" }))).toBe(true);
    expect(mayEnd(listed({ reopens: [press({ state: "WAITING", reopen_no: null, reopened_at: null })] }))).toBe(true);
    // Its five Reopens used: no Reopen, but End.
    expect(mayEnd(listed({ team_presses: 5 }))).toBe(true);
    for (const item of [listed({ failed_continues: 1 }), listed({ state: "OPEN", terminal_reason: null }), listed({ terminal_reason: "PERSON_ALLOWANCE_REACHED" }),
      listed({ account: "CLOSING" }), listed({ erased: true }), listed({ state: "DONE", terminal_reason: null }),
      listed({ terminal_reason: "RUN_SET_ASIDE:BACKSTOP", reopens: [press({ state: "WAITING", reopen_no: null, reopened_at: null })] })]) {
      expect(mayEnd(item), `${item.state} ${item.terminal_reason}`).toBe(false);
    }
    expect(mayEnd(listed(), false)).toBe(false);
  });

  it("a debate that failed before failure records were written: no failures, its stored code when it is one, and Reopen and End as any other", () => {
    const page = failedTasksPageOf({ items: [listed({ failures: [] }), listed({ run_id: "88888888-8888-4888-8888-888888888888", failures: [],
      terminal_reason: "something said in words" })], may_press: true });
    expect(page.items[0]).toMatchObject({ state: "WAITING_FOR_REOPEN", failures: [], failed_before_records: true, stored_code: "PROVIDER_PAGE_TEXT_UNPLACED",
      may_reopen: true, may_end: true });
    expect(page.items[1]).toMatchObject({ failed_before_records: true, stored_code: null });
    // It has no failure's code, so "Reopen all with this code" never takes it.
    expect(page.codes).toEqual([]);
    expect(storedCodeOf("RUNNER_EXECUTION_FAILED:UNRECOGNIZED_DOMAIN_ERROR")).toBe("UNRECOGNIZED_DOMAIN_ERROR");
    expect(storedCodeOf(null)).toBeNull();
  });
});

describe("0261: End, one press", () => {
  const endPorts = (read: FailedRunFactsWithOwner | null, done: Record<string, unknown> = { outcome: "ENDED", why: null }) => {
    const end = vi.fn(async (_input: Record<string, unknown>) => done);
    return { end, ports: { repository: { readReopenFacts: async () => read, end } as never } };
  };
  const endInput = (alert = vi.fn(async () => ({ alert: true }))) => ({ context: { staffId: STAFF, userId: STAFF } as never, tokenHash: "sha256:x",
    runId: RUN, operationId: "55555555-5555-4555-8555-555555555555", offered: true, reason: "TEAM_DECISION" as const, alert });

  it("ends under the reason the API judged, with its lists of stops that are not ours and the team's reason; the alert is asked for once", async () => {
    const { end, ports } = endPorts(facts({ reopens: [press({ state: "WAITING", reopen_no: null, reopened_at: null })] }));
    const alert = vi.fn(async () => ({ alert: true }));
    expect(await endFailedTask(endInput(alert), ports)).toEqual({ outcome: "ENDED", why: null });
    expect(end).toHaveBeenCalledWith(expect.objectContaining({ runId: RUN, seenReason: REASON, notOurs: RUN_STOP_CODES_NOT_OURS, reason: "TEAM_DECISION",
      alert: { alert: true }, offered: true }));
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it("refuses, asking no alert and ending nothing, what its page never promised to go on, what runs, what its person may still continue, and a set-aside", async () => {
    const cases: ReadonlyArray<readonly [FailedRunFactsWithOwner | null, Record<string, unknown>]> = [
      [null, { outcome: "NOT_FAILED", why: null }],
      [facts({ state: "DONE", terminal_reason: null }), { outcome: "NOT_FAILED", why: null }],
      [facts({ end: ENDED }), { outcome: "ALREADY_ENDED", why: null }],
      [facts({ state: "OPEN", terminal_reason: null }), { outcome: "ALREADY_RUNNING", why: null }],
      [facts({ terminal_reason: null }), { outcome: "NOT_CONTINUABLE", why: "NOT_CONTINUABLE" }],
      [facts({ terminal_reason: "PERSON_ALLOWANCE_REACHED" }), { outcome: "NOT_CONTINUABLE", why: "NOT_OURS" }],
      [facts({ account: "CLOSING" }), { outcome: "NOT_CONTINUABLE", why: "ACCOUNT" }],
      [facts({ erased: true }), { outcome: "NOT_CONTINUABLE", why: "GONE" }],
      [facts({ failed_continues: 1 }), { outcome: "CAN_CONTINUE", why: null }],
      // An upload's set-aside, moving or not: End does not apply to it (never "its page already says so").
      [facts({ terminal_reason: "RUN_SET_ASIDE:BACKSTOP", waived: true }), { outcome: "SET_ASIDE", why: null }],
      [facts({ terminal_reason: "RUNNER_EXECUTION_FAILED:RUN_SET_ASIDE:RELEASE_NOT_SERVED" }), { outcome: "SET_ASIDE", why: null }]
    ];
    for (const [read, expected] of cases) {
      const { end, ports } = endPorts(read);
      const alert = vi.fn(async () => ({ alert: true }));
      expect(await endFailedTask(endInput(alert), ports), JSON.stringify(expected)).toEqual(expected);
      expect(end).not.toHaveBeenCalled();
      expect(alert).not.toHaveBeenCalled();
    }
  });

  it("names the database's own answers", async () => {
    const answered = async (done: Record<string, unknown>) => endFailedTask(endInput(), endPorts(facts(), done).ports);
    expect(await answered({ outcome: "ALREADY", why: null })).toEqual({ outcome: "ALREADY_ENDED", why: null });
    expect(await answered({ outcome: "ALREADY_ENDED", why: null })).toMatchObject({ outcome: "ALREADY_ENDED" });
    expect(await answered({ outcome: "RUNNING", why: null })).toMatchObject({ outcome: "ALREADY_RUNNING" });
    expect(await answered({ outcome: "CHANGED", why: null })).toMatchObject({ outcome: "CHANGED" });
    expect(await answered({ outcome: "NOT_CONTINUABLE", why: "NOT_OURS" })).toEqual({ outcome: "NOT_CONTINUABLE", why: "NOT_OURS" });
    expect(await answered({ outcome: "ENDED", why: null })).toEqual({ outcome: "ENDED", why: null });
  });

  it("a Reopen of an ended debate is refused before the database is asked", async () => {
    const { reopen, ports } = reopenPorts(facts({ end: ENDED }));
    const alert = vi.fn(async () => ({ alert: true }));
    expect(await reopenFailedTask(pressInput(alert), ports)).toEqual({ outcome: "ENDED", why: null, room_expected_at: null });
    expect(reopen).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    // The database's own answer, should a press race an End.
    expect(await reopenFailedTask(pressInput(), reopenPorts(facts(), { outcome: "ENDED", press_no: null, reopen_no: null, why: null }).ports))
      .toEqual({ outcome: "ENDED", why: null, room_expected_at: null });
  });
});

describe("0261: the waits that end by themselves", () => {
  it("each end's alarm row is the database's; here only its journal line, never the sink (no second row); the sweep's order", async () => {
    const sunk: Readonly<Record<string, TeamAlarmFact>>[] = [];
    setTeamAlarmSink((line) => { sunk.push(line); });
    try {
      const lines: string[] = [];
      const endWaiting = vi.fn(async () => [{ run_id: RUN, ended_by: "FIFTH_REOPEN" as const, reason: "FIFTH_REOPEN_FAILED" as const }]);
      expect(await endWaitingRuns({ repository: { endWaiting }, log: (line) => lines.push(line) })).toBe(1);
      expect(endWaiting).toHaveBeenCalledWith(50, RUN_STOP_CODES_NOT_OURS);
      expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([{ kind: "DEBATEAI_TEAM_ALARM", alarm: FAILED_RUN_ENDED_BY_ITSELF, runId: RUN,
        endedBy: "FIFTH_REOPEN", reason: "FIFTH_REOPEN_FAILED" }]);
      expect(sunk).toEqual([]);

      const order: string[] = [];
      const mail = (name: string) => ({ reconcile: async () => { order.push(name); return 0; } }) as unknown as FinishedMailReconciler;
      await sweepFailedTasksOnce({
        waiting: { repository: { readWaiting: async () => { order.push("waiting"); return []; }, take: vi.fn(), drop: vi.fn() } },
        ends: { repository: { endWaiting: async () => { order.push("ends"); return []; } } },
        finished: mail("finished"), endedMail: mail("ended mail"),
        retire: { retire: async () => { order.push("retire"); return 0; } }
      }, 0);
      expect(order).toEqual(["waiting", "ends", "finished", "ended mail", "retire"]);
    } finally {
      setTeamAlarmSink(null);
    }
  });
});

describe("0261: the email that it cannot be continued", () => {
  it("claims only the ended ticks and sends RUN_ENDED once, with the debate's link; the owner's own words, a dig's own ending", async () => {
    const sendTemplated = vi.fn(async () => undefined);
    const claim = { wishId: "66666666-6666-4666-8666-666666666666", claimToken: "t", attempts: 0 };
    const claimFinished = vi.fn(async () => []);
    const claimEnded = vi.fn(async () => [claim]);
    const reconciler = new FinishedMailReconciler({ repository: { claim: claimFinished, claimEnded, complete: async (_claim: unknown, outcome: "SENT" | "RETRY" | "DROPPED") => outcome,
      read: async () => ({ userId: STAFF, ownerRef: OWNER, runId: RUN, debateRunId: RUN, dig: false, mailLocale: "ro", emailCiphertext: {} }) },
    users: { load: async () => Buffer.alloc(32, 1) }, channel: { sendTemplated }, appUrl: "https://dezbatere.ro", log: () => undefined }, "ENDED");
    // The address cannot be opened with a made-up key here: the send is tried and settles as a retry, after the right claim.
    await reconciler.reconcile();
    expect(claimEnded).toHaveBeenCalledTimes(1);
    expect(claimFinished).not.toHaveBeenCalled();
    const mail = renderTemplatedMail("RUN_ENDED", "en", finishedMailParams({ appUrl: "https://dezbatere.ro", debateRunId: RUN, dig: false }));
    expect(mail.subject).toBe("Your debate can't be continued");
    expect(mail.text).toContain("Unfortunately, the debate you asked us about cannot continue due to a problem on our side, but don't worry, we're working on "
      + "fixing it, and this debate does not count in your quota. You can ask the question again from its page; that starts a new debate.");
    expect(mail.text).toContain("Open it on the site");
    expect(mail.text).toContain(`https://dezbatere.ro/debates/${RUN}`);
    const romanian = renderTemplatedMail("RUN_ENDED", "ro", finishedMailParams({ appUrl: "https://dezbatere.ro", debateRunId: RUN, dig: false }));
    expect(romanian.subject).toBe("Dezbaterea dumneavoastră nu poate continua");
    expect(romanian.text).toContain(`https://dezbatere.ro/debates/${RUN}`);
    expect(romanian.text).toContain("Primiți acest e-mail pentru că ați bifat „Trimiteți-mi un e-mail când s-a terminat” pe pagină.");
    expect(mail.text).toContain("You get this email because you ticked “Email me when it has finished” on the page.");
    expectOwnWords("ro", "RUN_ENDED", false, ["mail.runEnded.subject", "mail.runEnded.done", "mail.runEnded.read", "mail.runFinished.why"],
      ["Your debate can't be continued", "Unfortunately, the debate", "Open it on the site", "You get this email"]);
    const dig = renderTemplatedMail("RUN_ENDED", "en", finishedMailParams({ appUrl: "https://dezbatere.ro", debateRunId: RUN, dig: true }));
    expect(dig.subject).toBe("Your dig can't be continued");
    expect(dig.text).toContain("Unfortunately, the dig you asked us about cannot continue due to a problem on our side, but don't worry, we're working on "
      + "fixing it, and this dig does not count in your quota. You can still write your report; it uses everything that finished.");
    expect(dig.text).not.toContain("starts a new debate");
    for (const locale of ["en", "ro"] as const) {
      expectOwnWords(locale, "RUN_ENDED", true, ["mail.runEnded.subjectDig", "mail.runEnded.digDone", "mail.runEnded.read", "mail.runFinished.why"]);
    }
  });
});

// Migration 0268: the AI turns skipped because our own code failed on them, listed apart beside the failed debates.
// The database's half is tests/integration/skipped-turn-rows-0268.test.ts.
describe("0268: turns skipped beside the list", () => {
  const DIG = "55555555-5555-4555-8555-555555555555";
  const skipped = (extra: Partial<SkippedTurnListed> = {}): SkippedTurnListed => ({ run_id: DIG, skip_no: 1, work_item_id: ITEM,
    skipped_at: "2026-12-12T10:00:00.000Z", outcome: "TURN_SKIPPED", cause: "NOT_SAVED", step: "REVIEW", code: "MAP_WRITE_REFUSED", path_ref: null,
    call_site_key: "REVIEW:seat-2", place: "apps/runner/src/index.ts:10 fileReview", debate_run_id: RUN, dig: true, ...extra });

  it("carries each skipped turn's ids, codes, key and place, and changes no item of the list: no Reopen, no End, no code to reopen", () => {
    const alone = failedTasksPageOf({ items: [listed()], may_press: true });
    const page = failedTasksPageOf({ items: [listed()], may_press: true }, new Set(), [skipped(),
      skipped({ run_id: RUN, skip_no: 2, cause: "IN_TURN", step: "EXPANSION", call_site_key: "EXPANSION:seat-1", debate_run_id: RUN, dig: false, place: "" })]);
    expect(page.items).toEqual(alone.items);
    expect(page.codes).toEqual(alone.codes);
    expect(alone.skipped_turns).toEqual([]);
    expect(page.skipped_turns).toEqual([
      { run_id: DIG, debate_run_id: RUN, dig: true, skip_no: 1, skipped_at: "2026-12-12T10:00:00.000Z", step: "REVIEW", cause: "NOT_SAVED",
        code: "MAP_WRITE_REFUSED", path_ref: null, call_site_key: "REVIEW:seat-2", place: "apps/runner/src/index.ts:10 fileReview" },
      { run_id: RUN, debate_run_id: RUN, dig: false, skip_no: 2, skipped_at: "2026-12-12T10:00:00.000Z", step: "EXPANSION", cause: "IN_TURN",
        code: "MAP_WRITE_REFUSED", path_ref: null, call_site_key: "EXPANSION:seat-1", place: "" }]);
    // The dig with only a skipped turn is not an item (it did not fail), and the page the route sends passes the contract.
    expect(page.items.map((item) => item.run_id)).toEqual([RUN]);
    expect(FailedTasksPageSchema.safeParse(page).success).toBe(true);
    expect(reopenAllCandidates(page, "MAP_WRITE_REFUSED")).toEqual([]);
  });
});
