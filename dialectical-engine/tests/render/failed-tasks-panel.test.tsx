// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, type FailedTaskItem, type FailedTasksPage } from "@debateai/contract";
import { FailedTasksPanel } from "../../apps/ui/components/staff/FailedTasksPanel.js";
import { V4FinishedMailTick } from "../../apps/ui/components/v4/V4FinishedMailTick.js";
import type { FailedTasksClient } from "../../apps/ui/lib/failedTasksApi.js";
import enStaff from "../../apps/ui/messages/en/staff.json";
import enV4 from "../../apps/ui/messages/en/v4.json";
import { CSRF_COOKIE, holdReadableCookies, STAFF_CSRF_COOKIE } from "../support/sessionCookie.js";

/*
 * Migration 0257 on the Team page and on the person's page: "Debates and digs that did not finish" (each line's state, its newest failure,
 * Reopen with its confirmation and its outcome, "Reopen all with this code"), and the "Email me when it has finished" tick. Ids and codes
 * only on the team's side.
 */
const S = enStaff as Readonly<Record<string, string>>;
const V = enV4 as Readonly<Record<string, string>>;
const RUN = "11111111-1111-4111-8111-111111111111";
const DIG = "22222222-2222-4222-8222-222222222222";
const ITEM = "33333333-3333-4333-8333-333333333333";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const mounted: Array<{ root: Root; host: HTMLDivElement }> = [];
beforeEach(() => { holdReadableCookies(CSRF_COOKIE, STAFF_CSRF_COOKIE); });
afterEach(async () => {
  for (const { root, host } of mounted.splice(0)) {
    await act(async () => { root.unmount(); });
    host.remove();
  }
  vi.restoreAllMocks();
});
async function mount(element: ReturnType<typeof createElement>): Promise<HTMLDivElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => { root.render(element); });
  await act(async () => { await Promise.resolve(); });
  return host;
}
const click = async (element: Element) => { await act(async () => { (element as HTMLElement).click(); }); await act(async () => { await Promise.resolve(); }); };
const button = (host: HTMLElement, name: string) => [...host.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim().startsWith(name))!;

function item(extra: Partial<FailedTaskItem> = {}): FailedTaskItem {
  return { run_id: RUN, debate_run_id: RUN, dig: false, state: "WAITING_FOR_REOPEN", why: null, newest_failure_at: "2026-12-10T10:00:00.000Z",
    failures: [{ failure_no: 4, work_item_id: ITEM, failed_at: "2026-12-10T10:00:00.000Z", outcome: "FAILED", code: "PROVIDER_PAGE_TEXT_UNPLACED",
      step: "ARGUING", path_ref: "b1", call_site_key: "JUDGE", place: "packages/providers/src/sent-form.ts:120 unplaced", mail_state: "SENT",
      mail_skipped_reason: null }],
    failed_continues: 2, team_presses: 0, texts_kept_until: "2027-01-09T10:00:00.000Z", finished_mail: true, reopens: [], may_reopen: true, ...extra };
}
function client(page: FailedTasksPage, answer = { outcome: "STARTED" as const, why: null, room_expected_at: null }) {
  return { cancel: vi.fn(), read: vi.fn(async () => page), reopen: vi.fn(async () => answer),
    reopenAll: vi.fn(async () => ({ results: [{ ...answer, run_id: RUN }] })) } as unknown as FailedTasksClient & { reopen: ReturnType<typeof vi.fn> };
}

describe("Debates and digs that did not finish", () => {
  it("lists each line with its state, its newest failure and whether its person asked for an email; never the person", async () => {
    const page: FailedTasksPage = { items: [item(), item({ run_id: DIG, debate_run_id: RUN, dig: true, state: "NOT_CONTINUABLE", why: "ACCOUNT", may_reopen: false,
      finished_mail: false })], may_press: true, codes: [{ code: "PROVIDER_PAGE_TEXT_UNPLACED", count: 1 }] };
    const host = await mount(createElement(FailedTasksPanel, { client: client(page) }));
    expect(host.textContent).toContain(S["staff.failedTasks.title"]);
    expect(host.textContent).toContain(`Debate ${RUN}`);
    expect(host.textContent).toContain(`Dig ${DIG} of debate ${RUN}`);
    expect(host.textContent).toContain("Failed: waiting for Reopen");
    expect(host.textContent).toContain("2 of 2 Continues failed");
    expect(host.textContent).toContain("Cannot be continued: its person's account is closed or closing");
    expect(host.textContent).toContain("Its person asked for an email when it finishes.");
    expect(host.textContent).toContain("email to support sent");
    expect(host.textContent).toContain("Reopen all with this code (1)");
    // Reopen is offered only where the server says so; both lines may still be failed, so each has the door to what it holds (0258).
    expect([...host.querySelectorAll("[data-failed-task] button")].map((candidate) => candidate.textContent))
      .toEqual(["Reopen", S["staff.failedTaskDoor.button"], S["staff.failedTaskDoor.button"]]);
  });

  it("Reopen asks first, with what its person pays, then says what happened; a locked tools refusal says so", async () => {
    const api = client({ items: [item()], may_press: true, codes: [] });
    const host = await mount(createElement(FailedTasksPanel, { client: api }));
    await click(button(host, "Reopen"));
    expect(host.textContent).toContain(S["staff.failedTasks.confirmLine"]);
    expect(host.textContent).toContain("Its person pays only for what has not run yet, from their month. A call bought again is the site's.");
    const confirm = [...host.querySelectorAll("[data-failed-task-confirm] button")].find((candidate) => candidate.textContent === "Reopen")!;
    await click(confirm);
    expect(api.reopen).toHaveBeenCalledWith(RUN);
    expect(host.textContent).toContain("Started. The runner takes it on its next pass.");

    const locked = client({ items: [item()], may_press: true, codes: [] });
    locked.reopen.mockRejectedValue(new ContractHttpError("HTTP_ERROR" as never, 503, "STAFF_ALERT_UNAVAILABLE", "STAFF_ALERT_UNAVAILABLE"));
    const second = await mount(createElement(FailedTasksPanel, { client: locked }));
    await click(button(second, "Reopen"));
    await click([...second.querySelectorAll("[data-failed-task-confirm] button")].find((candidate) => candidate.textContent === "Reopen")!);
    expect(second.textContent).toContain("The team tools are locked. Unlock them to reopen.");
  });

  it("a press that waits for room says on which day it starts by itself, or that it starts once there is room", async () => {
    const dated = client({ items: [item()], may_press: true, codes: [] }, { outcome: "WAITING_FOR_ROOM", why: null, room_expected_at: "2027-01-01T00:00:00.000Z" } as never);
    const host = await mount(createElement(FailedTasksPanel, { client: dated }));
    await click(button(host, "Reopen"));
    await click([...host.querySelectorAll("[data-failed-task-confirm] button")].find((candidate) => candidate.textContent === "Reopen")!);
    expect(host.textContent).toContain("Its person's month has no room. It starts by itself on 1 January 2027.");
    const unknown = client({ items: [item()], may_press: true, codes: [] }, { outcome: "WAITING_FOR_ROOM", why: null, room_expected_at: null } as never);
    const second = await mount(createElement(FailedTasksPanel, { client: unknown }));
    await click(button(second, "Reopen"));
    await click([...second.querySelectorAll("[data-failed-task-confirm] button")].find((candidate) => candidate.textContent === "Reopen")!);
    expect(second.textContent).toContain("Its person's month has no room. It starts by itself once there is room.");
  });

  it("a failed read draws nothing at all", async () => {
    const api = client({ items: [], may_press: false, codes: [] });
    (api.read as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("refused"));
    const host = await mount(createElement(FailedTasksPanel, { client: api }));
    expect(host.textContent).toBe("");
  });
});

// Migration 0261: "End: cannot be continued" on a line waiting for the team, with one reason from the fixed list and a confirmation that
// says it cannot be undone; an ended line says so, by whom (or by itself), when and why.
describe("End: cannot be continued", () => {
  const ended = (extra: Partial<FailedTaskItem> = {}) => client({ items: [item({ may_end: true, ...extra })], may_press: true, codes: [] });
  const endConfirm = (host: HTMLElement) => [...host.querySelectorAll("[data-failed-task-end-confirm] button")].find((candidate) => candidate.textContent === "End it")!;
  async function choose(host: HTMLElement, reason: string): Promise<void> {
    const select = host.querySelector<HTMLSelectElement>("[data-failed-task-end-confirm] select")!;
    await act(async () => {
      select.value = reason;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  it("asks for one reason first, says it cannot be undone and what else it does, then says what happened", async () => {
    const api = ended({ state: "WAITING_FOR_ROOM", may_reopen: false });
    const end = vi.fn(async () => ({ outcome: "ENDED" as const, why: null }));
    Object.assign(api, { end });
    const host = await mount(createElement(FailedTasksPanel, { client: api }));
    await click(button(host, "End: cannot be continued"));
    expect(host.textContent).toContain(S["staff.failedTasks.endConfirmLine"]);
    expect(S["staff.failedTasks.endConfirmLine"]).toContain("This cannot be undone.");
    expect(host.textContent).toContain(S["staff.failedTasks.endMail"]);
    expect(host.textContent).toContain(S["staff.failedTasks.endWaiting"]);
    // The five reasons of the fixed list, and nothing to type.
    expect([...host.querySelectorAll("[data-failed-task-end-confirm] option")].map((option) => option.textContent).filter((label) => label !== ""))
      .toEqual(["We cannot fix what stops it", "Its saved record cannot be read back", "An AI it was set to use is no longer offered",
        "This release cannot run its settings", "Not worth fixing for this one"]);
    expect(host.querySelector("[data-failed-task-end-confirm] input, [data-failed-task-end-confirm] textarea")).toBeNull();
    expect(endConfirm(host).disabled).toBe(true);
    await choose(host, "RECORD_BROKEN");
    expect(endConfirm(host).disabled).toBe(false);
    await click(endConfirm(host));
    expect(end).toHaveBeenCalledWith(RUN, "RECORD_BROKEN");
    expect(host.textContent).toContain("Ended. Its page now says it cannot continue. Its AI calls were taken out of its person's month.");
  });

  it("a dig's confirmation names the dig; a refusal of locked tools says so in End's own words", async () => {
    const api = ended({ run_id: DIG, dig: true, finished_mail: false });
    Object.assign(api, { end: vi.fn(async () => { throw new ContractHttpError("HTTP_ERROR" as never, 503, "STAFF_ALERT_UNAVAILABLE", "STAFF_ALERT_UNAVAILABLE"); }) });
    const host = await mount(createElement(FailedTasksPanel, { client: api }));
    await click(button(host, "End: cannot be continued"));
    expect(host.textContent).toContain(S["staff.failedTasks.endConfirmLineDig"]);
    expect(host.textContent).not.toContain(S["staff.failedTasks.endMail"]);
    await choose(host, "NO_FIX");
    await click(endConfirm(host));
    expect(host.textContent).toContain("The team tools are locked. Unlock them to end a debate.");
  });

  it("an ended line says it, by whom or by itself, when and why; no Reopen and no End; its door still opens; it no longer waits", async () => {
    const page: FailedTasksPage = { may_press: true, codes: [], items: [
      item({ state: "ENDED", may_reopen: false, may_end: false, end: { ended_at: "2026-12-11T09:30:00.000Z", ended_by: "TEAM", staff_id: ITEM,
        reason: "MODEL_GONE" } }),
      item({ run_id: DIG, dig: true, state: "ENDED", may_reopen: false, may_end: false, end: { ended_at: "2026-12-11T10:00:00.000Z", ended_by: "FIFTH_REOPEN",
        staff_id: null, reason: "FIFTH_REOPEN_FAILED" } })] };
    const host = await mount(createElement(FailedTasksPanel, { client: client(page) }));
    expect(host.textContent).toContain("Ended: it cannot be continued");
    expect(host.textContent).toContain(`by staff member ${ITEM}. Why: An AI it was set to use is no longer offered.`);
    expect(host.textContent).toContain("Ended by itself");
    expect(host.textContent).toContain("Why: Its fifth Reopen failed.");
    expect([...host.querySelectorAll("[data-failed-task] button")].map((candidate) => candidate.textContent))
      .toEqual([S["staff.failedTaskDoor.button"], S["staff.failedTaskDoor.button"]]);
    expect(host.querySelector("[data-failed-tasks-panel]")?.textContent).not.toMatch(/Reopen all/u);
  });
});

describe("End and the rows that failed before failure records were written (0261)", () => {
  it("a set-aside pressed anyway is answered truthfully; an old row says it failed before failures were recorded, with its code, and has no door", async () => {
    const api = client({ may_press: true, codes: [], items: [item({ may_end: true }), item({ run_id: DIG, failures: [], failed_before_records: true,
      stored_code: "UNRECOGNIZED_DOMAIN_ERROR", may_end: true, finished_mail: false })] });
    Object.assign(api, { end: vi.fn(async () => ({ outcome: "SET_ASIDE" as const, why: null })) });
    const host = await mount(createElement(FailedTasksPanel, { client: api }));
    const old = host.querySelector(`[data-failed-task="${DIG}"]`)!;
    expect(old.textContent).toContain("Failed before failures were recorded");
    expect(old.textContent).toContain("UNRECOGNIZED_DOMAIN_ERROR");
    expect([...old.querySelectorAll("button")].map((candidate) => candidate.textContent)).toEqual(["Reopen", "End: cannot be continued"]);
    await click(button(host, "End: cannot be continued"));
    const select = host.querySelector<HTMLSelectElement>("[data-failed-task-end-confirm] select")!;
    await act(async () => { select.value = "NO_FIX"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await click([...host.querySelectorAll("[data-failed-task-end-confirm] button")].find((candidate) => candidate.textContent === "End it")!);
    expect(host.textContent).toContain("An update set it aside, so End does not apply to it. Reopen it if it can move to this release.");
    expect(host.textContent).not.toContain("Its page already says so");
  });
});

// Migration 0267: the AI turns skipped because our own code failed on them while the debate went on, after the list.
describe("Turns skipped (0267)", () => {
  it("one line per skipped turn with its debate, when, step, key, code and cause, the place on demand; no press, no door, and it does not wait", async () => {
    const page: FailedTasksPage = { items: [], may_press: true, codes: [], skipped_turns: [
      { run_id: DIG, debate_run_id: RUN, dig: true, skip_no: 1, skipped_at: "2026-12-12T10:00:00.000Z", step: "REVIEW", cause: "NOT_SAVED",
        code: "MAP_WRITE_REFUSED", path_ref: "b1", call_site_key: "REVIEW:seat-2", place: "apps/runner/src/index.ts:10 fileReview\napps/runner/src/index.ts:20 run" },
      { run_id: RUN, debate_run_id: RUN, dig: false, skip_no: 2, skipped_at: "2026-12-12T09:00:00.000Z", step: "EXPANSION", cause: "IN_TURN",
        code: "PROVIDER_PAGE_TEXT_UNPLACED", path_ref: null, call_site_key: "EXPANSION:seat-1", place: "" }] };
    const host = await mount(createElement(FailedTasksPanel, { client: client(page) }));
    const section = host.querySelector("[data-skipped-turns]")!;
    expect(section.textContent).toContain(S["staff.failedTasks.skipped.title"]);
    const [dig, debate] = [...section.querySelectorAll("[data-skipped-turn]")];
    expect(dig!.textContent).toContain(`${S["staff.failedTasks.skipped.label"]} · Dig ${DIG} of debate ${RUN}`);
    expect(dig!.textContent).toContain(S["staff.failedTasks.skipped.cause.NOT_SAVED"]);
    for (const fact of ["REVIEW", "REVIEW:seat-2", "MAP_WRITE_REFUSED", "b1"]) expect(dig!.textContent).toContain(fact);
    expect(dig!.querySelector("[data-skipped-turn-place] pre")?.textContent).toBe("apps/runner/src/index.ts:10 fileReview\napps/runner/src/index.ts:20 run");
    expect(debate!.textContent).toContain(`${S["staff.failedTasks.skipped.label"]} · Debate ${RUN}`);
    expect(debate!.textContent).toContain(S["staff.failedTasks.skipped.cause.IN_TURN"]);
    expect(debate!.querySelector("[data-skipped-turn-place]")).toBeNull();
    expect(section.querySelectorAll("button")).toHaveLength(0);
    expect([...host.querySelectorAll("button")].map((candidate) => candidate.textContent ?? "")
      .filter((text) => text.startsWith("Reopen") || text === S["staff.failedTasks.end"] || text === S["staff.failedTaskDoor.button"])).toEqual([]);
  });

  it("says when none was skipped, and draws no section for a server that sends none", async () => {
    const none = await mount(createElement(FailedTasksPanel, { client: client({ items: [item()], may_press: true, codes: [], skipped_turns: [] }) }));
    expect(none.querySelector("[data-skipped-turns-empty]")?.textContent).toBe(S["staff.failedTasks.skipped.empty"]);
    const before = await mount(createElement(FailedTasksPanel, { client: client({ items: [item()], may_press: true, codes: [] }) }));
    expect(before.querySelector("[data-skipped-turns]")).toBeNull();
  });
});

describe("Email me when it has finished", () => {
  it("ticked and saved, it says the email will come; a save that did not go through says so and the box goes back", async () => {
    const save = vi.fn(async (_run: string, on: boolean) => on);
    const host = await mount(createElement(V4FinishedMailTick, { runId: RUN, initial: false, catalog: V, save }));
    expect(host.textContent).toContain("Email me when it has finished");
    const box = host.querySelector<HTMLInputElement>("input[type=checkbox]")!;
    await click(box);
    expect(save).toHaveBeenCalledWith(RUN, true);
    expect(box.checked).toBe(true);
    expect(host.textContent).toContain("We'll email you when it has finished.");

    const refused = vi.fn(async () => null);
    const second = await mount(createElement(V4FinishedMailTick, { runId: RUN, initial: false, catalog: V, save: refused }));
    const other = second.querySelector<HTMLInputElement>("input[type=checkbox]")!;
    await click(other);
    expect(other.checked).toBe(false);
    expect(second.textContent).toContain("We couldn't save that just now. Please try again.");
  });
});
