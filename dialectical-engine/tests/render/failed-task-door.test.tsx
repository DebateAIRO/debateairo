// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FailedTaskDoor } from "../../apps/ui/components/staff/FailedTaskDoor.js";
import { FailedTasksPanel } from "../../apps/ui/components/staff/FailedTasksPanel.js";
import { TeamAlarmsPanel } from "../../apps/ui/components/staff/TeamAlarmsPanel.js";
import { createFailedTaskDoorClient } from "../../apps/ui/lib/failedTaskDoorApi.js";
import { createTeamAlarmsClient } from "../../apps/ui/lib/teamAlarmsApi.js";
import english from "../../apps/ui/messages/en/staff.json";
import romanian from "../../apps/ui/messages/ro/staff.json";
import { CSRF_COOKIE, holdReadableCookies, STAFF_CSRF_COOKIE } from "../support/sessionCookie.js";

beforeEach(() => holdReadableCookies(CSRF_COOKIE, STAFF_CSRF_COOKIE).drop);
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

/**
 * The door to a failed task's content and the team alarms (migration 0258), through the real clients over a fake server. The door's
 * entry point draws one button; pressed, the list of what the task holds, ids and kinds, with one button per item named for its kind;
 * one press opens that item (nothing is asked before), shows its text, a page's quotes and when it was opened; each refusal in plain
 * words. A task whose person turned "Help us improve" off shows only the sentence that says so. The list of failed tasks draws the door
 * on each line that is failed now. The team alarms: each alarm with its facts, the counted bursts, a day selector. The words of the items are made up.
 */
const S = english as Readonly<Record<string, string>>;
const RUN = "e1000000-0000-4000-8000-000000000001";
const ATTEMPT = "e2000000-0000-4000-8000-000000000002";
const REPLY = "e3000000-0000-4000-8000-000000000003";
const PAGE = "e4000000-0000-4000-8000-000000000004";
const STOPPED = "e5000000-0000-4000-8000-000000000005";
const AT = "2026-12-12T03:00:00.000Z";
const holdings = (state = "OPEN", offered = true) => ({ run_id: RUN, state, offered, work_item_id: RUN, failed_at: AT, holds_until: "2027-01-11T03:00:00.000Z",
  stop_code: "RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED", failures: 2, calls_total: 3,
  calls: [{ attempt_id: ATTEMPT, at: AT, site: "JUDGE:#", model: "preview:glm-test", outcome: "FAILED", prompt: true, reply_ref: REPLY }],
  pages: [{ page_id: PAGE, at: AT, chars: 1200, quotes: 1 }],
  refused_prompts: [{ prompt_id: STOPPED, refusal_no: 1, at: AT, code: "PROVIDER_PAGE_TEXT_UNPLACED", site: "JUDGE", kept: true }] });
const OPENED = { kind: "PAGE", item_id: PAGE, opened_at: AT, text: "The whole text of a page", detail: null, quotes: [{ label: "S1-1", text: "A quote kept from it" }],
  facts: { site: null, model: null, outcome: null, code: null, at: AT, chars: 1200, parse_status: null } };

function server(answers: Readonly<{ list?: () => Response; open?: () => Response }> = {}) {
  const asked: Array<Readonly<{ path: string; method: string }>> = [];
  const fetchImplementation = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input).slice(String(input).indexOf("/v1/")), "http://localhost");
    asked.push({ path: url.pathname, method: init?.method ?? "GET" });
    if (url.pathname.endsWith("/open")) return answers.open?.() ?? Response.json(OPENED);
    if (url.pathname.startsWith("/v1/admin/failed-task-content/")) return answers.list?.() ?? Response.json(holdings());
    return Response.json({ error: "UNEXPECTED" }, { status: 500 });
  }) as typeof fetch;
  return { client: createFailedTaskDoorClient({ fetchImplementation }), asked };
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const text = (selector: string) => host.querySelector(selector)?.textContent ?? "";
async function press(element: Element | null) { await act(async () => { (element as HTMLElement).click(); }); }
const button = (words: string) => [...host.querySelectorAll("button")].find((item) => item.textContent === words) ?? null;

describe("the failed task's door", () => {
  it("draws one button; pressed, it lists what the task holds without opening anything; one more press opens one item", async () => {
    const api = server();
    await act(async () => root.render(<FailedTaskDoor runId={RUN} client={api.client} catalog={english}/>));
    expect(api.asked).toEqual([]);
    await press(button(S["staff.failedTaskDoor.button"]!));
    expect(api.asked).toEqual([{ path: `/v1/admin/failed-task-content/${RUN}`, method: "GET" }]);
    expect(text(`#failed-task-door-${RUN}`)).toBe(S["staff.failedTaskDoor.title"]);
    expect(text("[data-failed-task-calls]")).toContain("The newest 1 of 3 calls.");
    expect(text("[data-failed-task-pages]")).toContain("1,200 characters, 1 quotes");
    expect([...host.querySelectorAll("[data-failed-task-open]")].map((item) => [item.getAttribute("data-failed-task-open"), item.textContent])).toEqual([
      [`PROMPT:${ATTEMPT}`, S["staff.failedTaskDoor.kind.PROMPT"]], [`REPLY:${REPLY}`, S["staff.failedTaskDoor.kind.REPLY"]],
      [`PAGE:${PAGE}`, S["staff.failedTaskDoor.kind.PAGE"]], [`REFUSED_PROMPT:${STOPPED}`, S["staff.failedTaskDoor.kind.REFUSED_PROMPT"]]]);
    await press(host.querySelector(`[data-failed-task-open="PAGE:${PAGE}"]`));
    expect(api.asked.at(-1)).toEqual({ path: `/v1/admin/failed-task-content/${RUN}/PAGE/${PAGE}/open`, method: "POST" });
    expect(text("[data-failed-task-text]")).toBe("The whole text of a page");
    expect(text("[data-failed-task-quotes]")).toContain("A quote kept from it");
    expect(text(`[data-failed-task-reading="PAGE:${PAGE}"]`)).toContain("This opening is written in the audit trail.");
    await press(button(S["staff.failedTaskDoor.close"]!));
    expect(host.innerHTML).not.toContain("The whole text of a page");
    expect(button(S["staff.failedTaskDoor.button"]!)).not.toBeNull();
  });

  it("says each refusal in plain words and shows nothing of the item", async () => {
    const cases: ReadonlyArray<readonly [number, string, string]> = [
      [409, "FAILED_TASK_READ_NOT_FAILED", "Only a task that is still failed, and failed in the last 30 days, can be opened."],
      [409, "FAILED_TASK_READ_GONE", "This debate can no longer be read: it was deleted, it changed hands, its account is closed or closing, or its key is gone. Nothing was opened."],
      [409, "FAILED_TASK_READ_TURNED_OFF", "This person turned “Help us improve” off. Nothing is shown."],
      [409, "FAILED_TASK_READ_EXPIRED", "Opening took too long, so nothing is shown. Try again."],
      [503, "STAFF_ALERT_UNAVAILABLE", "Team tools are locked, so nothing was opened."],
      [409, "FAILED_TASK_READ_NOT_OURS", S["staff.failedTaskDoor.notOurs"]!],
      [404, "FAILED_TASK_READ_NOT_FOUND", S["staff.failedTaskDoor.notFound"]!],
      [500, "STAFF_UNAVAILABLE", S["staff.failedTaskDoor.failed"]!]];
    for (const [status, error, words] of cases) {
      const api = server({ open: () => Response.json({ error }, { status }) });
      await act(async () => root.render(<FailedTaskDoor key={error} runId={RUN} client={api.client} catalog={english} startOpen/>));
      await press(host.querySelector(`[data-failed-task-open="REPLY:${REPLY}"]`));
      expect(text("[data-failed-task-said]"), error).toBe(words);
      expect(host.querySelector("[data-failed-task-text]")).toBeNull();
    }
  });

  it("with the person's switch off shows only the sentence that says so; names the items but offers no opening when the reading is not offered or the stop was not ours", async () => {
    // Even were the server to send items with the switch off, the page shows none of them, and none of the failure's facts.
    const off = server({ list: () => Response.json(holdings("TURNED_OFF")) });
    await act(async () => root.render(<FailedTaskDoor key="off" runId={RUN} client={off.client} catalog={english} startOpen/>));
    expect(text("[data-failed-task-state]")).toBe("This person turned “Help us improve” off. Nothing is shown.");
    for (const part of ["[data-failed-task-call]", "[data-failed-task-page]", "[data-failed-task-refused-prompt]", "[data-failed-task-open]", "[data-failed-task-facts]",
      "[data-failed-task-empty]"]) expect(host.querySelector(part), part).toBeNull();
    const notOffered = server({ list: () => Response.json(holdings("OPEN", false)) });
    await act(async () => root.render(<FailedTaskDoor key="not-offered" runId={RUN} client={notOffered.client} catalog={english} startOpen/>));
    expect(text("[data-failed-task-state]")).toBe(S["staff.failedTaskDoor.notOffered"]);
    expect(host.querySelector("[data-failed-task-call]")).not.toBeNull();
    expect(host.querySelector("[data-failed-task-open]")).toBeNull();
    const notOurs = server({ list: () => Response.json({ ...holdings("NOT_OURS"), calls: [], pages: [], refused_prompts: [], calls_total: 0 }) });
    await act(async () => root.render(<FailedTaskDoor key="not-ours" runId={RUN} client={notOurs.client} catalog={english} startOpen/>));
    expect(text("[data-failed-task-state]")).toBe(S["staff.failedTaskDoor.notOurs"]);
    expect(host.querySelector("[data-failed-task-empty]")).toBeNull();
  });

  it("the list of failed tasks draws the door on each line failed now, and only there; pressed, it reads that line's run", async () => {
    const api = server();
    const line = (run: string, state: string) => ({ run_id: run, debate_run_id: run, dig: false, state, why: null, newest_failure_at: AT, failures: [],
      failed_continues: 2, team_presses: 0, texts_kept_until: null, finished_mail: false, reopens: [], may_reopen: false });
    const page = { may_press: true, codes: [], items: [line(RUN, "WAITING_FOR_REOPEN"), line(ATTEMPT, "FINISHED"), line(PAGE, "CAN_CONTINUE"), line(STOPPED, "NOT_OURS")] };
    const list = { cancel: () => undefined, read: async () => page, reopen: async () => { throw new Error("unused"); }, reopenAll: async () => { throw new Error("unused"); } };
    await act(async () => root.render(<FailedTasksPanel client={list as never} doorClient={api.client} catalog={english}/>));
    await act(async () => { await Promise.resolve(); });
    expect([...host.querySelectorAll("[data-failed-task-door]")].map((door) => door.getAttribute("data-failed-task-door"))).toEqual([RUN, PAGE]);
    expect(api.asked).toEqual([]);
    await press(host.querySelector(`[data-failed-task-door="${RUN}"] button`));
    expect(api.asked).toEqual([{ path: `/v1/admin/failed-task-content/${RUN}`, method: "GET" }]);
    expect(host.querySelector(`[data-failed-task-holdings="${RUN}"]`)).not.toBeNull();
  });

  it("draws the door on a line that cannot be continued too: one whose texts are kept opens, one whose texts are gone answers its refusal", async () => {
    const GONE_RUN = "e6000000-0000-4000-8000-000000000006";
    const line = (run: string, why: string) => ({ run_id: run, debate_run_id: run, dig: false, state: "NOT_CONTINUABLE", why, newest_failure_at: AT, failures: [],
      failed_continues: 2, team_presses: 0, texts_kept_until: null, finished_mail: false, reopens: [], may_reopen: false });
    const page = { may_press: true, codes: [], items: [line(RUN, "NOT_CONTINUABLE"), line(GONE_RUN, "GONE")] };
    const list = { cancel: () => undefined, read: async () => page, reopen: async () => { throw new Error("unused"); }, reopenAll: async () => { throw new Error("unused"); } };
    const api = server({ list: () => Response.json(holdings()) });
    await act(async () => root.render(<FailedTasksPanel client={list as never} doorClient={api.client} catalog={english}/>));
    await act(async () => { await Promise.resolve(); });
    expect([...host.querySelectorAll("[data-failed-task-door]")].map((door) => door.getAttribute("data-failed-task-door"))).toEqual([RUN, GONE_RUN]);
    await press(host.querySelector(`[data-failed-task-door="${RUN}"] button`));
    expect(host.querySelector(`[data-failed-task-holdings="${RUN}"]`)).not.toBeNull();
    // The line whose texts are gone: the server says the task is no longer readable, and the door says only that.
    const gone = server({ list: () => Response.json({ ...holdings("NOT_FAILED"), run_id: GONE_RUN, calls: [], pages: [], refused_prompts: [], calls_total: 0 }) });
    await act(async () => root.render(<FailedTasksPanel key="gone" client={{ ...list, read: async () => ({ ...page, items: [line(GONE_RUN, "GONE")] }) } as never}
      doorClient={gone.client} catalog={english}/>));
    await act(async () => { await Promise.resolve(); });
    await press(host.querySelector(`[data-failed-task-door="${GONE_RUN}"] button`));
    expect(gone.asked).toEqual([{ path: `/v1/admin/failed-task-content/${GONE_RUN}`, method: "GET" }]);
    expect(text(`[data-failed-task-door="${GONE_RUN}"] [data-failed-task-state]`)).toBe(S["staff.failedTaskDoor.notFailed"]);
    expect(host.querySelector(`[data-failed-task-door="${GONE_RUN}"] [data-failed-task-empty]`)).toBeNull();
    expect([...host.querySelectorAll(`[data-failed-task-door="${GONE_RUN}"] button`)].map((item) => item.textContent)).not.toContain(S["staff.failedTaskDoor.kind.PAGE"]);
  });

  it("has every word in English and Romanian", () => {
    const keys = Object.keys(english).filter((key) => key.startsWith("staff.failedTaskDoor.") || key.startsWith("staff.teamAlarms."));
    expect(keys.length).toBe(48);
    for (const key of keys) expect((romanian as Record<string, string>)[key], key).toBeTypeOf("string");
  });
});

describe("the team alarms", () => {
  it("lists each alarm with its facts and the bursts counted, and asks again for another span", async () => {
    const asked: string[] = [];
    const fetchImplementation = (async (input: RequestInfo | URL) => {
      asked.push(String(input).slice(String(input).indexOf("/v1/")));
      return Response.json({ money: true, counted: [{ day: "2026-12-12", alarm: "PROVIDER_MODEL_NAME_DIFFERS", count: 7 }],
        alarms: [{ at: AT, alarm: "END_STEP_CEILING_REFUSED", run_id: RUN, source: "RUNNER", facts: { code: "STORY_COST_ENVELOPE_REACHED", spentMicros: 1200 } }] });
    }) as typeof fetch;
    await act(async () => root.render(<TeamAlarmsPanel client={createTeamAlarmsClient({ fetchImplementation })} catalog={english}/>));
    expect(asked).toEqual(["/v1/admin/team-alarms?days=7"]);
    expect(text("[data-team-alarm=\"END_STEP_CEILING_REFUSED\"]")).toContain("code: STORY_COST_ENVELOPE_REACHED");
    expect(text("[data-team-alarm=\"END_STEP_CEILING_REFUSED\"]")).toContain(`Debate ${RUN}`);
    expect(text("[data-team-alarm=\"END_STEP_CEILING_REFUSED\"]")).toContain(S["staff.teamAlarms.source.RUNNER"]);
    expect(text("[data-team-alarms-counted]")).toContain("7 more PROVIDER_MODEL_NAME_DIFFERS alarms that day were counted, not listed.");
    const select = host.querySelector("select") as HTMLSelectElement;
    await act(async () => { select.value = "90"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(asked.at(-1)).toBe("/v1/admin/team-alarms?days=90");
  });

  it("draws nothing for an account the server refuses, and says when there were none", async () => {
    const refused = (async () => Response.json({ error: "STAFF_REQUEST_REFUSED" }, { status: 403 })) as typeof fetch;
    await act(async () => root.render(<TeamAlarmsPanel client={createTeamAlarmsClient({ fetchImplementation: refused })} catalog={english}/>));
    expect(host.innerHTML).toBe("");
    const none = (async () => Response.json({ money: false, counted: [], alarms: [] })) as typeof fetch;
    await act(async () => root.render(<TeamAlarmsPanel key="none" client={createTeamAlarmsClient({ fetchImplementation: none })} catalog={english}/>));
    expect(text("[data-team-alarms-empty]")).toBe("No alarms in the last 7 days.");
  });
});
