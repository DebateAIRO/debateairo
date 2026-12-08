// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiProblemsPanel } from "../../apps/ui/components/staff/AiProblemsPanel.js";
import { readableRow } from "../../apps/ui/components/staff/ReadReplyPanel.js";
import { createAiProblemsClient } from "../../apps/ui/lib/aiProblemsApi.js";
import english from "../../apps/ui/messages/en/staff.json";
import romanian from "../../apps/ui/messages/ro/staff.json";
import { CSRF_COOKIE, holdReadableCookies, STAFF_CSRF_COOKIE } from "../support/sessionCookie.js";

beforeEach(() => holdReadableCookies(CSRF_COOKIE, STAFF_CSRF_COOKIE).drop);
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

/**
 * "Read this reply" on the AI problems tab (migration 0235), through the real client over a fake server: offered only on a problem
 * call with a stored reply, never on a backup that answered; the Owner's reason first, then the reply and the check's words; each
 * refusal in plain words; closing the panel drops what was read. The words of the reply are made up.
 */
const S = english as Readonly<Record<string, string>>;
const DEBATE = "e1000000-0000-4000-8000-000000000001";
const REFUSED = "e2000000-0000-4000-8000-000000000002";
const BACKUP = "e3000000-0000-4000-8000-000000000003";
const ANSWER = "A reply only a model wrote";
const DETAIL = "The check's own words about it";
const row = (overrides: Record<string, unknown>) => ({
  at: "2026-12-07T21:30:00.000Z", run_id: DEBATE, root_run_id: DEBATE, started_at: "2026-12-07T20:00:00.000Z", plan_tier: "premium", publication_ref: null,
  step: "INVESTIGATION_REPORT:ANSWER_CHECK", words: "the final report: checking its answer", site: "INVESTIGATION_REPORT:ANSWER_CHECK:1", model: "preview:glm-test",
  level: "high", kind: "FORM_REFUSED", backup: false, issues: null, input_tokens: 11, output_tokens: 22, thinking_tokens: 0, limit: 8_192, charge_micros: 33,
  ended: "NOT_ANSWERED", reply_ref: REFUSED, ...overrides
});
const PAGE = {
  days: 7, from: "2026-12-01", to: "2026-12-07", sends: 3, problems: 3, lines_total: 0, lines: [],
  latest: [row({}), row({ at: "2026-12-07T21:20:00.000Z", kind: "BACKUP_ASKED", backup: true, ended: "BACKUP", reply_ref: BACKUP }),
    row({ at: "2026-12-07T21:10:00.000Z", kind: "NO_ANSWER", reply_ref: null, ended: "BACKUP" })],
  tasks: { reports: { count: 0, newest: [] }, stories: { count: 0, newest: [] }, debates: { count: 0, newest: [] } }
};

function server(answer: () => Response = () => Response.json({ reply: ANSWER, refusal_detail: DETAIL, parse_status: "SCHEMA_FAILED" })) {
  const asked: Array<Readonly<{ path: string; method: string; body: unknown; cache: string | undefined; csrf: string | null }>> = [];
  const fetchImplementation = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input).slice(String(input).indexOf("/v1/")), "http://localhost");
    asked.push({ path: url.pathname, method: init?.method ?? "GET", body: init?.body === undefined ? null : JSON.parse(String(init.body)), cache: init?.cache,
      csrf: new Headers(init?.headers).get("x-staff-csrf-token") });
    if (url.pathname === "/v1/admin/ai-problems") return Response.json(PAGE);
    if (url.pathname === `/v1/admin/ai-problems/replies/${REFUSED}/read`) return answer();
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
async function type(selector: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function press(element: Element | null) { await act(async () => { (element as HTMLElement).click(); }); }
const button = (words: string) => [...host.querySelectorAll("button")].find((item) => item.textContent === words) ?? null;
async function submit() { await act(async () => { host.querySelector<HTMLFormElement>("[data-ai-problems-read] form")!.requestSubmit(); }); }

describe("Read this reply", () => {
  it("is offered only on a problem call with a stored reply, never on a backup that answered", async () => {
    await mount(server());
    const offered = [...host.querySelectorAll("[data-ai-problems-read-open]")].map((item) => item.getAttribute("data-ai-problems-read-open"));
    expect(offered).toEqual([REFUSED]);
    expect(readableRow(row({}) as never)).toBe(true);
    expect(readableRow(row({ kind: "BACKUP_ASKED" }) as never)).toBe(false);
    expect(readableRow(row({ kind: "CUT_OFF", reply_ref: null }) as never)).toBe(false);
    expect(readableRow(row({ kind: "CUT_OFF", backup: true }) as never)).toBe(true);
  });

  it("asks the Owner's reason first, then shows the reply and the check's words; closing drops them", async () => {
    const api = server();
    await mount(api);
    await press(host.querySelector(`[data-ai-problems-read-open="${REFUSED}"]`));
    expect(text("#ai-problems-read-title")).toBe("Read this reply");
    expect(text("[data-ai-problems-read]")).toContain(S["staff.aiProblems.read.hint"]);
    expect(document.activeElement?.id).toBe("ai-problems-read-reason");
    // No reason, no request.
    await submit();
    expect(text("[data-ai-problems-read-said]")).toBe(S["staff.aiProblems.read.reasonInvalid"]);
    expect(api.asked.filter((request) => request.method === "POST")).toEqual([]);
    await type("#ai-problems-read-reason", "The report check keeps refusing");
    await submit();
    expect(api.asked.filter((request) => request.method === "POST")).toEqual([{ path: `/v1/admin/ai-problems/replies/${REFUSED}/read`, method: "POST",
      body: { reason: "The report check keeps refusing" }, cache: "no-store", csrf: expect.any(String) }]);
    expect(text("[data-ai-problems-read-reply]")).toBe(ANSWER);
    expect(text("[data-ai-problems-read-detail]")).toBe(DETAIL);
    expect(host.querySelector("#ai-problems-read-reason")).toBeNull();
    await press(button(S["staff.aiProblems.read.close"]!));
    expect(host.querySelector("[data-ai-problems-read]")).toBeNull();
    expect(host.innerHTML).not.toContain(ANSWER);
    // Opened again, the panel starts empty: nothing of the earlier reading was kept.
    await press(host.querySelector(`[data-ai-problems-read-open="${REFUSED}"]`));
    expect(host.innerHTML).not.toContain(ANSWER);
    expect(host.querySelector<HTMLInputElement>("#ai-problems-read-reason")!.value).toBe("");
  });

  it("says each refusal in plain words, and shows no reply", async () => {
    const cases: ReadonlyArray<readonly [number, string, string]> = [
      [409, "REPLY_READ_NOT_ALLOWED", "This person has not allowed reading. Nothing was opened."],
      [409, "REPLY_READ_NOT_OFFERED", S["staff.aiProblems.read.notOffered"]!],
      [409, "REPLY_READ_DEBATE_GONE", S["staff.aiProblems.read.debateGone"]!],
      [404, "REPLY_READ_NOT_A_PROBLEM", S["staff.aiProblems.read.notAProblem"]!],
      [409, "REPLY_READ_ACCOUNT_CLOSED", S["staff.aiProblems.read.accountClosed"]!],
      [503, "STAFF_ALERT_UNAVAILABLE", S["staff.aiProblems.read.locked"]!],
      [503, "STAFF_UNAVAILABLE", S["staff.aiProblems.read.failed"]!]
    ];
    for (const [status, code, words] of cases) {
      await act(async () => root.unmount());
      root = createRoot(host);
      await mount(server(() => Response.json({ error: code }, { status })));
      await press(host.querySelector(`[data-ai-problems-read-open="${REFUSED}"]`));
      await type("#ai-problems-read-reason", "Looking at the fault");
      await submit();
      expect(text("[data-ai-problems-read-said]"), code).toBe(words);
      expect(host.querySelector("[data-ai-problems-read-reply]"), code).toBeNull();
    }
  });

  it("the Romanian catalogue holds every new key with the English words until it is translated", () => {
    const ro = romanian as Readonly<Record<string, string>>;
    const keys = Object.keys(S).filter((key) => key.startsWith("staff.aiProblems.read."));
    expect(keys.length).toBe(18);
    for (const key of keys) expect(ro[key], key).toBe(S[key]);
  });
});
