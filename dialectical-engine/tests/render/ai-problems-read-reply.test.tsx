// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiProblemsPanel } from "../../apps/ui/components/staff/AiProblemsPanel.js";
import { AiWorkReadersPanel } from "../../apps/ui/components/staff/AiWorkReadersPanel.js";
import { readableRow } from "../../apps/ui/components/staff/ReadReplyPanel.js";
import { createAiProblemsClient } from "../../apps/ui/lib/aiProblemsApi.js";
import type { AiWorkReadersClient } from "../../apps/ui/lib/aiWorkReadersApi.js";
import english from "../../apps/ui/messages/en/staff.json";
import romanian from "../../apps/ui/messages/ro/staff.json";
import { CSRF_COOKIE, holdReadableCookies, STAFF_CSRF_COOKIE } from "../support/sessionCookie.js";

beforeEach(() => holdReadableCookies(CSRF_COOKIE, STAFF_CSRF_COOKIE).drop);
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

/**
 * "Read this reply" on the AI problems tab (migration 0235), through the real client over a fake server: offered on every call with
 * a stored reply while the server offers the reading, in the row's first cell; one press opens the panel, a second opens the reply
 * (no reason asked); then why it was allowed, the reply, the check's words and the facts; each refusal in plain words; closing the
 * panel drops what was read. Below, the Owner's list of who may read AI work. The words of the reply are made up.
 */
const S = english as Readonly<Record<string, string>>;
const DEBATE = "e1000000-0000-4000-8000-000000000001";
const REFUSED = "e2000000-0000-4000-8000-000000000002";
const BACKUP = "e3000000-0000-4000-8000-000000000003";
const REPORT = "e4000000-0000-4000-8000-000000000004";
const MEMBER = "e5000000-0000-4000-8000-000000000005";
const ANSWER = "A reply only a model wrote";
const DETAIL = "The check's own words about it";
const READ = { reply: ANSWER, refusal_detail: DETAIL, basis: "PAID", facts: { site: "INVESTIGATION_REPORT:ANSWER_CHECK:1", model: "preview:glm-test", outcome: "FAILED",
  level: "high", started_at: "2026-12-07T21:29:00.000Z", finished_at: "2026-12-07T21:30:00.000Z", parse_status: "SCHEMA_FAILED", failure_class: null,
  finish_reason: "stop", limit: 8192, thinking_tokens: 512, issues: ["TOO_LONG@problem"] } };
const row = (overrides: Record<string, unknown>) => ({
  at: "2026-12-07T21:30:00.000Z", run_id: DEBATE, root_run_id: DEBATE, started_at: "2026-12-07T20:00:00.000Z", plan_tier: "premium", publication_ref: null,
  step: "INVESTIGATION_REPORT:ANSWER_CHECK", name: "Report: answer check", words: "the final report: checking its answer", site: "INVESTIGATION_REPORT:ANSWER_CHECK:1", model: "preview:glm-test",
  level: "high", kind: "FORM_REFUSED", backup: false, issues: null, input_tokens: 11, output_tokens: 22, thinking_tokens: 0, limit: 8_192, charge_micros: 33,
  ended: "NOT_ANSWERED", reply_ref: REFUSED, ...overrides
});
const page = (reading: boolean) => ({
  days: 7, from: "2026-12-01", to: "2026-12-07", sends: 3, problems: 3, lines_total: 0, lines: [], reading, money: true,
  latest: [row({}), row({ at: "2026-12-07T21:20:00.000Z", kind: "BACKUP_ASKED", backup: true, ended: "BACKUP", reply_ref: BACKUP }),
    row({ at: "2026-12-07T21:10:00.000Z", kind: "NO_ANSWER", reply_ref: null, ended: "BACKUP" }),
    row({ at: "2026-12-07T21:05:00.000Z", step: "PUBLIC_REPORT:ANSWER_CHECK", site: "PUBLIC_REPORT:ANSWER_CHECK:1", reply_ref: REPORT })],
  tasks: { reports: { count: 0, newest: [] }, stories: { count: 0, newest: [] }, debates: { count: 0, newest: [] } }
});

function server(answer: () => Response = () => Response.json(READ), reading = true) {
  const asked: Array<Readonly<{ path: string; method: string; body: unknown; cache: string | undefined; csrf: string | null }>> = [];
  const fetchImplementation = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input).slice(String(input).indexOf("/v1/")), "http://localhost");
    asked.push({ path: url.pathname, method: init?.method ?? "GET", body: init?.body === undefined ? null : JSON.parse(String(init.body)), cache: init?.cache,
      csrf: new Headers(init?.headers).get("x-staff-csrf-token") });
    if (url.pathname === "/v1/admin/ai-problems") return Response.json(page(reading));
    if (url.pathname === `/v1/admin/ai-work/${REFUSED}/read`) return answer();
    return Response.json({ error: "UNEXPECTED" }, { status: 500 });
  }) as typeof fetch;
  return { client: createAiProblemsClient({ fetchImplementation }), asked };
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const mount = async (api: ReturnType<typeof server>) => { await act(async () => root.render(<AiProblemsPanel client={api.client} catalog={english}/>)); };
const text = (selector: string) => host.querySelector(selector)?.textContent ?? "";
async function press(element: Element | null) { await act(async () => { (element as HTMLElement).click(); }); }
const button = (words: string) => [...host.querySelectorAll("button")].find((item) => item.textContent === words) ?? null;
const openReply = () => press(button(S["staff.aiProblems.read.open"]!));

describe("Read this reply", () => {
  it("is offered on every call with a stored reply while the server offers the reading, in the row's first cell", async () => {
    await mount(server());
    const offered = [...host.querySelectorAll("[data-ai-problems-read-open]")].map((item) => item.getAttribute("data-ai-problems-read-open"));
    expect(offered).toEqual([REFUSED, BACKUP, REPORT]);
    // In the first cell, beside the time, so it is in reach without scrolling the table sideways; not under the Ids any more.
    for (const item of host.querySelectorAll("[data-ai-problems-read-open]")) {
      expect(item.closest("td")).toBe(item.closest("tr")!.querySelector("td"));
      expect(item.closest("[data-ai-problems-ids]")).toBeNull();
    }
    expect(readableRow(row({}) as never)).toBe(true);
    expect(readableRow(row({ kind: "BACKUP_ASKED" }) as never)).toBe(true);
    expect(readableRow(row({ site: "PUBLIC_REPORT:STORY:1" }) as never)).toBe(true);
    expect(readableRow(row({ reply_ref: null }) as never)).toBe(false);
  });

  it("is not offered while the server does not offer the reading", async () => {
    await mount(server(undefined, false));
    expect(host.querySelector("[data-ai-problems-rows]")).not.toBeNull();
    expect(host.querySelector("[data-ai-problems-read-open]")).toBeNull();
  });

  it("opens the panel first, then the reply with one more press; shows why, the reply, the check's words and the facts; closing drops them", async () => {
    const api = server();
    await mount(api);
    await press(host.querySelector(`[data-ai-problems-read-open="${REFUSED}"]`));
    expect(text("#ai-problems-read-title")).toBe("Read this reply");
    expect(text("[data-ai-problems-read]")).toContain(S["staff.aiProblems.read.hint"]);
    expect(document.activeElement?.textContent).toBe(S["staff.aiProblems.read.open"]);
    // Nothing asked yet, and no reason to choose or type.
    expect(api.asked.filter((request) => request.method === "POST")).toEqual([]);
    expect(host.querySelector("[data-ai-problems-read] select, [data-ai-problems-read] input")).toBeNull();
    await openReply();
    expect(api.asked.filter((request) => request.method === "POST")).toEqual([{ path: `/v1/admin/ai-work/${REFUSED}/read`, method: "POST",
      body: {}, cache: "no-store", csrf: expect.any(String) }]);
    expect(text("[data-ai-problems-read-basis]")).toBe(S["staff.aiProblems.read.basis.PAID"]);
    expect(text("[data-ai-problems-read-reply]")).toBe(ANSWER);
    expect(text("[data-ai-problems-read-detail]")).toBe(DETAIL);
    const facts = [...host.querySelectorAll("[data-ai-problems-read-fact]")].map((item) => [item.getAttribute("data-ai-problems-read-fact"), item.querySelector("dd")!.textContent]);
    expect(facts).toEqual([["site", "INVESTIGATION_REPORT:ANSWER_CHECK:1"], ["model", "preview:glm-test"], ["outcome", "FAILED"], ["level", "high"],
      ["started", expect.stringContaining("21:29")], ["finished", expect.stringContaining("21:30")], ["parse", "SCHEMA_FAILED"], ["finishReason", "stop"],
      ["limit", "8192"], ["thinking", "512"], ["issues", "TOO_LONG@problem"]]);
    expect(button(S["staff.aiProblems.read.open"]!)).toBeNull();
    await press(button(S["staff.aiProblems.read.close"]!));
    expect(host.querySelector("[data-ai-problems-read]")).toBeNull();
    expect(host.innerHTML).not.toContain(ANSWER);
    // Opened again, the panel starts empty: nothing of the earlier reading was kept.
    await press(host.querySelector(`[data-ai-problems-read-open="${REFUSED}"]`));
    expect(host.innerHTML).not.toContain(ANSWER);
    expect(button(S["staff.aiProblems.read.open"]!)).not.toBeNull();
  });

  it("says each refusal in plain words, and shows no reply", async () => {
    const cases: ReadonlyArray<readonly [number, string, string]> = [
      [409, "AI_WORK_READ_NOT_OFFERED", S["staff.aiProblems.read.notOffered"]!],
      [404, "AI_WORK_READ_NOT_FOUND", S["staff.aiProblems.read.notFound"]!],
      [409, "AI_WORK_READ_ACCOUNT_CLOSED", S["staff.aiProblems.read.accountClosed"]!],
      [409, "AI_WORK_READ_CHANGED_HANDS", S["staff.aiProblems.read.changedHands"]!],
      [409, "AI_WORK_READ_DEBATE_GONE", S["staff.aiProblems.read.debateGone"]!],
      [409, "AI_WORK_READ_TURNED_OFF", "This person turned “Help us improve” off. Nothing is shown."],
      [409, "AI_WORK_READ_EXPIRED", S["staff.aiProblems.read.expired"]!],
      [503, "STAFF_ALERT_UNAVAILABLE", S["staff.aiProblems.read.locked"]!],
      [403, "STAFF_REQUEST_REFUSED", S["staff.aiProblems.read.failed"]!],
      [503, "STAFF_UNAVAILABLE", S["staff.aiProblems.read.failed"]!]
    ];
    for (const [status, code, words] of cases) {
      await act(async () => root.unmount());
      root = createRoot(host);
      await mount(server(() => Response.json({ error: code }, { status })));
      await press(host.querySelector(`[data-ai-problems-read-open="${REFUSED}"]`));
      await openReply();
      expect(text("[data-ai-problems-read-said]"), code).toBe(words);
      expect(host.querySelector("[data-ai-problems-read-reply]"), code).toBeNull();
    }
  });

  it("the Romanian catalogue holds every new key with the English words until it is translated, and none of the old reasons", () => {
    const ro = romanian as Readonly<Record<string, string>>;
    const keys = Object.keys(S).filter((key) => key.startsWith("staff.aiProblems.read.") || key.startsWith("staff.aiWorkReaders."));
    expect(keys.length).toBe(53);
    for (const key of keys) expect(ro[key], key).toBe(S[key]);
    for (const catalog of [S, ro]) expect(Object.keys(catalog).filter((key) => key.includes(".read.reason"))).toEqual([]);
  });
});

describe("Who may read AI work", () => {
  const members = (since: string | null) => ({ members: [{ staff_id: MEMBER, pseudonym: `staff-${MEMBER.replaceAll("-", "")}`, since }] });
  function readers(first: ReturnType<typeof members> | Error, after = first) {
    let current = first;
    const client = {
      cancel: vi.fn(),
      read: vi.fn(async () => { if (current instanceof Error) throw current; return current; }),
      give: vi.fn(async () => { current = after; return { operation_id: MEMBER, outcome: "COMPLETED", recorded_at: "2026-12-08T04:00:00.000Z" }; }),
      takeBack: vi.fn(async () => { current = after; return { operation_id: MEMBER, outcome: "COMPLETED", recorded_at: "2026-12-08T04:00:00.000Z" }; })
    };
    return client;
  }
  const show = async (client: ReturnType<typeof readers>) => {
    await act(async () => root.render(<AiWorkReadersPanel client={client as unknown as AiWorkReadersClient} catalog={english}/>));
    await act(async () => { await Promise.resolve(); });
  };

  it("renders nothing for anyone but the Owner", async () => {
    const client = readers(new Error("FORBIDDEN"));
    await show(client);
    expect(host.innerHTML).toBe("");
  });

  it("lists each member with whether they may read; Allow asks for the key, then says it is done", async () => {
    const client = readers(members(null), members("2026-12-08T04:00:00.000Z"));
    await show(client);
    expect(text("[data-ai-work-reader]")).toContain(S["staff.aiWorkReaders.mayNot"]);
    await press(button(S["staff.aiWorkReaders.give"]!));
    expect(text("[data-ai-work-readers-confirm]")).toContain(`Allow staff-${MEMBER.replaceAll("-", "")} to read AI work?`);
    expect(client.give).not.toHaveBeenCalled();
    await press(button(S["staff.aiWorkReaders.confirm"]!));
    expect(client.give).toHaveBeenCalledWith(MEMBER);
    expect(text("[data-ai-work-readers]")).toContain(S["staff.aiWorkReaders.given"]);
    expect(text("[data-ai-work-reader]")).toContain("May read AI work since 8 Dec 2026");
    await press(button(S["staff.aiWorkReaders.takeBack"]!));
    await press(button(S["staff.aiWorkReaders.cancel"]!));
    expect(client.takeBack).not.toHaveBeenCalled();
  });
});
