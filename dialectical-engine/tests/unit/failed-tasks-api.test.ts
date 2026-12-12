// Failed debates and digs, and Reopen (migration 0257), on the API's side: the states the Team page shows, the press (the API's rule on
// the stop, the room for the debate's own person, the alert asked for only when a press would do something), the sweep of presses
// waiting for room, the support email of each failure, and the person's "it has finished" mail. The database's half is
// tests/integration/failed-tasks-0257.test.ts.
import { describe, expect, it, vi } from "vitest";
import type { FailedRunFactsWithOwner, FailedRunReopened, FailedTaskListed, RunFailureMailClaim, WaitingReopen } from "@debateai/db";
import { renderMail as renderTemplatedMail } from "@debateai/mail-templates";
import {
  FinishedMailReconciler, RUN_STOP_CODES_NOT_OURS, drainRunFailureMail, drainWaitingReopens, failedTaskStateOf, failedTasksPageOf, finishedMailParams,
  reopenAllCandidates, reopenAllWithCode, reopenFailedTask, runFailureMailParams, runFailureStandsNow, type FailedTaskRoom
} from "../../apps/api/src/failed-tasks.js";

const RUN = "11111111-1111-4111-8111-111111111111";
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

  it("sends each claimed failure of ours once to the support mailbox, and never one that is not ours", async () => {
    const complete = vi.fn(async () => "RECORDED" as const);
    const sendTemplated = vi.fn(async () => undefined);
    // The one rule, stopIsOurs: a wall, a path list refused for good and a debate never queued are not ours.
    const claimed = [claim(), claim({ failure_no: 3, code: "INTERNAL_FUNDING_UNAVAILABLE" }), claim({ failure_no: 4, code: "PATHS_SET_MISSING" }),
      claim({ failure_no: 5, code: "RUN_SETUP_FAILED:WORK_QUEUE" })];
    const repository = { claim: vi.fn(async (_limit: number, _notOurs: readonly string[]) => claimed), complete };
    expect(await drainRunFailureMail({ repository, mail: { sendTemplated }, publicAppUrl: "https://dezbatere.ro", to: "support@dezbatere.ro" })).toBe(1);
    expect(repository.claim.mock.calls[0]![1]).toEqual(RUN_STOP_CODES_NOT_OURS);
    expect(RUN_STOP_CODES_NOT_OURS).toEqual(expect.arrayContaining(["PERSON_ALLOWANCE_REACHED", "PATHS_SET_MISSING"]));
    expect(sendTemplated).toHaveBeenCalledTimes(1);
    expect(sendTemplated).toHaveBeenCalledWith(expect.objectContaining({ to: "support@dezbatere.ro", templateId: "RUN_FAILURE_NOTICE", locale: "en" }));
    expect(complete.mock.calls.map((call) => (call as unknown[])[1])).toEqual(["SENT", "SKIPPED", "SKIPPED", "SKIPPED"]);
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
    const mail = renderTemplatedMail("RUN_FINISHED", "ro", finishedMailParams({ appUrl: "https://dezbatere.ro", debateRunId: RUN, dig: false }));
    expect(mail.subject).toBe("Your debate has finished");
    expect(mail.text).toContain("The debate you asked us about has finished. It went on from where it stopped.");
    expect(mail.text).toContain("Read it on the site");
    expect(mail.text).toContain("You get this email because you ticked “Email me when it has finished” on the debate's page.");
    const dig = renderTemplatedMail("RUN_FINISHED", "en", finishedMailParams({ appUrl: "https://dezbatere.ro", debateRunId: RUN, dig: true }));
    expect(dig.subject).toBe("Your dig has finished");
    expect(dig.text).toContain("The dig you asked us about has finished. What it found is on your debate's map.");
  });
});
