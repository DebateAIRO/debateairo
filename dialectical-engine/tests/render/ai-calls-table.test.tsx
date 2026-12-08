// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiCallsTable } from "../../apps/ui/components/staff/AiCallsTable.js";
import { AiProblemsPanel } from "../../apps/ui/components/staff/AiProblemsPanel.js";
import { createAiProblemsClient } from "../../apps/ui/lib/aiProblemsApi.js";
import english from "../../apps/ui/messages/en/staff.json";
import romanian from "../../apps/ui/messages/ro/staff.json";
import { CSRF_COOKIE, holdReadableCookies, STAFF_CSRF_COOKIE } from "../support/sessionCookie.js";

beforeEach(() => holdReadableCookies(CSRF_COOKIE, STAFF_CSRF_COOKIE).drop);
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

/**
 * "Every AI call" of one debate (migration 0236), through the real client over a fake server: the calls in the order they were
 * made, each with its part of the debate, step, AI, level, how it ended, how it was sent, tokens, the tokens it wrote to the
 * vendor's prompt cache (0238), limit and (for the Owner) charge;
 * "Read this reply" in the first cell of each call with a stored reply; the next 500 on demand; filters by step and AI over what
 * was read, saying so while more are left; the calls with a problem alone, read again from the server; a member's table with no
 * Charged column, reached from a row of the AI problems tab; one reading panel at a time; plain sentences for an unknown id and a
 * read that failed. Every amount and id is made up.
 */
const S = english as Readonly<Record<string, string>>;
const DEBATE = "d1000000-0000-4000-8000-000000000001";
const DIG = "d2000000-0000-4000-8000-000000000002";
const PUBLIC_DIG = "d3000000-0000-4000-8000-000000000003";
const OTHER = "d4000000-0000-4000-8000-000000000004";
const REPLY_A = "d5000000-0000-4000-8000-000000000005";
const REPLY_B = "d6000000-0000-4000-8000-000000000006";
const PROBLEM_REPLY = "d7000000-0000-4000-8000-000000000007";
const GLM = "preview:glm-test";
const QWEN = "preview:qwen-test";
const READ = { reply: "A reply only a model wrote", refusal_detail: null, basis: "PAID", facts: { site: "JUDGE:root:0:seat:runnerUp", model: GLM, outcome: "OK",
  level: "high", started_at: "2026-12-07T20:01:00.000Z", finished_at: "2026-12-07T20:01:30.000Z", parse_status: "PARSED", failure_class: null,
  finish_reason: "stop", limit: 8192, thinking_tokens: 512, issues: null } };

const call = (sequence: number, overrides: Record<string, unknown> = {}) => ({
  sequence, run_id: DEBATE, started_at: `2026-12-07T20:${String(sequence % 60).padStart(2, "0")}:00.000Z`, finished_at: "2026-12-07T21:00:00.000Z",
  step: "JUDGE:root", name: "Debate: positions", words: "writing the positions", site: "JUDGE:root:0", model: GLM, level: "high", outcome: "OK", kind: null,
  second_send: false, backup: false, repair: false, input_tokens: 5_500, output_tokens: 660, thinking_tokens: 512, cached_tokens: 4_400,
  cache_write_tokens: 1_100, limit: 8192, charge_micros: 33, reply_ref: null, ...overrides
});
const RUNS = [{ run_id: DEBATE, parent_run_id: null, started_at: "2026-12-07T20:00:00.000Z", public_dig: false },
  { run_id: DIG, parent_run_id: DEBATE, started_at: "2026-12-07T20:30:00.000Z", public_dig: false },
  { run_id: PUBLIC_DIG, parent_run_id: DEBATE, started_at: "2026-12-07T20:40:00.000Z", public_dig: true }];
/** The first page of everything: four calls, more to come. */
const FIRST = [
  call(1, { site: "JUDGE:root:0:seat:main", model: QWEN, level: "none", outcome: "TIMED_OUT", kind: "NO_ANSWER", input_tokens: null, output_tokens: null,
    thinking_tokens: null, cached_tokens: null, cache_write_tokens: null, limit: null, charge_micros: null }),
  call(2, { site: "JUDGE:root:0:seat:runnerUp", backup: true, reply_ref: REPLY_A }),
  call(3, { run_id: DIG, step: "PATH_REWRITE:WRITER", name: "Dig: path rewrite", words: "a dig: rewriting its path", site: "PATH_REWRITE:WRITER:1",
    second_send: true, reply_ref: REPLY_B, cache_write_tokens: 0 }),
  call(4, { run_id: PUBLIC_DIG, step: "REPAIR:STRUCTURE", name: "Repair: reply form", words: null, site: "REPAIR:STRUCTURE:JUDGE:defender:root0:r0:p0",
    model: QWEN, repair: true, level: null, charge_micros: 11, cache_write_tokens: null })
];
/** The page after it: one more call, the last. */
const SECOND = [call(5, { run_id: DIG, step: "PATH_REWRITE:WRITER", name: "Dig: path rewrite", words: "a dig: rewriting its path", site: "PATH_REWRITE:WRITER:3",
  outcome: "FAILED", kind: "CUT_OFF", model: QWEN, reply_ref: PROBLEM_REPLY })];
const PROBLEMS = [FIRST[0]!, SECOND[0]!];

type Asked = Readonly<{ path: string; search: string; method: string }>;
function server({ money = true, reading = true, status, nextStatus }: { money?: boolean; reading?: boolean; status?: number; nextStatus?: number } = {}) {
  const asked: Asked[] = [];
  const priced = (rows: readonly Record<string, unknown>[]) => money ? rows : rows.map((row) => ({ ...row, charge_micros: null }));
  const page = (rows: readonly Record<string, unknown>[], only: boolean, next: number | null) =>
    ({ root_run_id: DEBATE, runs: RUNS, calls: 5, problems: 2, only_problems: only, rows: priced(rows), next, reading, money });
  const fetchImplementation = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input).slice(String(input).indexOf("/v1/")), "http://localhost");
    asked.push({ path: url.pathname, search: url.search, method: init?.method ?? "GET" });
    if (url.pathname === `/v1/admin/ai-calls/${DEBATE}`) {
      const only = url.searchParams.get("only") === "problems";
      if (url.searchParams.has("after")) {
        if (nextStatus !== undefined) return Response.json({ error: "STAFF_UNAVAILABLE" }, { status: nextStatus });
        return Response.json(page(SECOND, only, null));
      }
      if (status !== undefined) return Response.json({ error: status === 404 ? "NOT_FOUND" : "STAFF_UNAVAILABLE" }, { status });
      return Response.json(only ? page(PROBLEMS, true, null) : page(FIRST, false, 4));
    }
    if (url.pathname === `/v1/admin/ai-calls/${OTHER}`) return Response.json({ error: "NOT_FOUND" }, { status: 404 });
    if (url.pathname === `/v1/admin/ai-work/${REPLY_A}/read` || url.pathname === `/v1/admin/ai-work/${PROBLEM_REPLY}/read`) return Response.json(READ);
    if (url.pathname === "/v1/admin/ai-problems") return Response.json(problemsTab(money));
    return Response.json({ error: "UNEXPECTED" }, { status: 500 });
  }) as typeof fetch;
  return { client: createAiProblemsClient({ fetchImplementation }), asked };
}
/** The AI problems tab with one latest problem of the debate above, as a reader gets it (no charge) or the Owner. */
function problemsTab(money: boolean) {
  return {
    days: 7, from: "2026-12-01", to: "2026-12-07", sends: 5, problems: 1, lines_total: 0, lines: [], reading: true, money,
    latest: [{ at: "2026-12-07T21:00:00.000Z", run_id: DIG, root_run_id: DEBATE, started_at: "2026-12-07T20:00:00.000Z", plan_tier: "premium", publication_ref: null,
      step: "PATH_REWRITE:WRITER", name: "Dig: path rewrite", words: "a dig: rewriting its path", site: "PATH_REWRITE:WRITER:3", model: QWEN, level: "high",
      kind: "CUT_OFF", backup: false, issues: null, input_tokens: 11, output_tokens: 22, thinking_tokens: 0, limit: 8192, charge_micros: money ? 33 : null,
      ended: "NOT_ANSWERED", reply_ref: PROBLEM_REPLY }],
    tasks: { reports: { count: 0, newest: [] }, stories: { count: 0, newest: [] }, debates: { count: 0, newest: [] } }
  };
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const table = async (api: ReturnType<typeof server>, ref = DEBATE) => {
  await act(async () => root.render(<AiCallsTable debateRef={ref} client={api.client} catalog={english} locale="en"/>));
};
const text = (selector: string) => host.querySelector(selector)?.textContent ?? "";
const heads = () => [...host.querySelectorAll("[data-ai-calls-rows] thead th")].map((cell) => cell.textContent);
const cells = () => [...host.querySelectorAll("[data-ai-calls-rows] tbody tr")].map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent));
async function press(element: Element | null) { await act(async () => { (element as HTMLElement).click(); }); }
async function pick(id: string, value: string) {
  const select = host.querySelector<HTMLSelectElement>(`#${id}`)!;
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
}
const button = (words: string) => [...host.querySelectorAll("button")].find((item) => item.textContent === words) ?? null;

describe("every AI call of one debate", () => {
  it("lists the calls in the order they ended, each with its part, step, AI, level, ending, way of sending, tokens, cache writes, limit and charge", async () => {
    const api = server();
    await table(api);
    expect(api.asked).toEqual([{ path: `/v1/admin/ai-calls/${DEBATE}`, search: "", method: "GET" }]);
    expect(heads()).toEqual(["Started (UTC)", "Part", "Step", "AI", "Thinking", "How it ended", "Sent as", "Tokens in / out / thinking / from cache",
      "Written to cache", "Limit", "Charged", "Ids"]);
    const rows = cells();
    expect(rows.map((row) => row.slice(1, 11))).toEqual([
      ["The debate", "Debate: positions (writing the positions)", QWEN, "none", "Took too long · No answer", "—", "— / — / — / —", "—", "—", "—"],
      ["The debate", "Debate: positions (writing the positions)", GLM, "high", "Answered", "backup", "5,500 / 660 / 512 / 4,400", "1,100", "8,192", "$0.000033"],
      ["Dig 1 · d2000000", "Dig: path rewrite (a dig: rewriting its path)", GLM, "high", "Answered", "same AI again", "5,500 / 660 / 512 / 4,400", "0", "8,192", "$0.000033"],
      ["Public dig 2 · d3000000", "Repair: reply form", QWEN, "—", "Answered", "repair", "5,500 / 660 / 512 / 4,400", "—", "8,192", "$0.000011"]
    ]);
    // The numbers' columns are set as numbers, the cache writes' among them; the Ids column is not.
    const numbered = [...host.querySelectorAll("[data-ai-calls-rows] tbody tr:first-child td")].map((cell) => cell.className === "num");
    expect(numbered).toEqual([false, false, false, false, false, false, false, true, true, true, true, false]);
    expect(rows[0]![0]).toBe("7 Dec 2026, 20:01:00");
    expect(text("[data-ai-calls-count]")).toBe(`Showing 4 of 5 AI calls, in the order they ended. ${S["staff.aiCalls.partial"]}`);
    // The call site and the stored reply's id, on expand; never what the AI wrote.
    expect(text("[data-ai-calls-row='2'] [data-ai-calls-ids]")).toContain("Call site: JUDGE:root:0:seat:runnerUp");
    expect(text("[data-ai-calls-row='2'] [data-ai-calls-ids]")).toContain(`Stored reply: ${REPLY_A}`);
    expect(host.textContent).not.toContain(READ.reply);
  });

  it("offers \"Read this reply\" in the first cell of each call with a stored reply, and opens it with the AI problems tab's own panel", async () => {
    const api = server();
    await table(api);
    const offered = [...host.querySelectorAll("[data-ai-calls-read-open]")];
    expect(offered.map((item) => item.getAttribute("data-ai-calls-read-open"))).toEqual([REPLY_A, REPLY_B]);
    for (const item of offered) expect(item.closest("td")).toBe(item.closest("tr")!.querySelector("td"));
    await press(offered[0]!);
    expect(host.querySelector(`[data-ai-problems-read="${REPLY_A}"]`)).not.toBeNull();
    // One press opens the panel; the reply is opened only by its own button, which the audit trail records.
    expect(api.asked.some((asked) => asked.path.includes("/ai-work/"))).toBe(false);
    await press(button(S["staff.aiProblems.read.open"]!));
    expect(api.asked.at(-1)).toEqual({ path: `/v1/admin/ai-work/${REPLY_A}/read`, search: "", method: "POST" });
    expect(text("[data-ai-problems-read-reply]")).toBe(READ.reply);
    await press(button(S["staff.aiProblems.read.close"]!));
    expect(host.querySelector("[data-ai-problems-read]")).toBeNull();
  });

  it("offers no reading while the server does not offer it", async () => {
    await table(server({ reading: false }));
    expect(host.querySelectorAll("[data-ai-calls-read-open]")).toHaveLength(0);
    expect(cells()).toHaveLength(4);
  });

  it("reads the next calls on demand and adds them below; filters by step and AI over what was read", async () => {
    const api = server();
    await table(api);
    await pick(`ai-calls-model-${DEBATE}`, QWEN);
    expect(cells().map((row) => row[1])).toEqual(["The debate", "Public dig 2 · d3000000"]);
    await pick(`ai-calls-model-${DEBATE}`, "");
    await press(host.querySelector("[data-ai-calls-next]"));
    expect(api.asked.at(-1)).toEqual({ path: `/v1/admin/ai-calls/${DEBATE}`, search: "?after=4", method: "GET" });
    expect(cells()).toHaveLength(5);
    expect(cells()[4]!.slice(5, 7)).toEqual(["Failed · Cut off", "—"]);
    expect(text("[data-ai-calls-count]")).toBe("Showing 5 of 5 AI calls, in the order they ended.");
    expect(host.querySelector("[data-ai-calls-next]")).toBeNull();
    await pick(`ai-calls-step-${DEBATE}`, "PATH_REWRITE:WRITER");
    expect(cells().map((row) => row[2])).toEqual(["Dig: path rewrite (a dig: rewriting its path)", "Dig: path rewrite (a dig: rewriting its path)"]);
    expect([...host.querySelectorAll<HTMLOptionElement>(`#ai-calls-step-${DEBATE} option`)].map((option) => option.textContent))
      .toEqual(["All", "Debate: positions", "Dig: path rewrite", "Repair: reply form"]);
  });

  it("the calls with a problem alone are read again from the server, all of them, the last page's newest included", async () => {
    const api = server();
    await table(api);
    await act(async () => { host.querySelector<HTMLInputElement>("[data-ai-calls-only]")!.click(); });
    expect(api.asked.at(-1)).toEqual({ path: `/v1/admin/ai-calls/${DEBATE}`, search: "?only=problems", method: "GET" });
    expect(cells().map((row) => row[5])).toEqual(["Took too long · No answer", "Failed · Cut off"]);
    expect(text("[data-ai-calls-count]")).toBe("Showing 2 of 2 AI calls with a problem, in the order they ended.");
  });

  it("keeps what was read when the next calls cannot be read, and says so", async () => {
    await table(server({ nextStatus: 503 }));
    await press(host.querySelector("[data-ai-calls-next]"));
    expect(cells()).toHaveLength(4);
    expect(text("[data-ai-calls-more-said]")).toBe(S["staff.aiCalls.nextFailed"]);
  });

  it("says so in a plain sentence when no debate has the id, and when the calls cannot be read", async () => {
    await table(server(), OTHER);
    expect(text("[data-ai-calls-said]")).toBe(S["staff.aiCalls.notFound"]);
    await act(async () => root.unmount());
    root = createRoot(host);
    await table(server({ status: 503 }));
    expect(text("[data-ai-calls-said]")).toBe(S["staff.aiCalls.failed"]);
  });

  it("the Romanian catalogue holds every key of the table, with the same English words until it is translated", () => {
    const ro = romanian as Readonly<Record<string, string>>;
    const keys = [...Object.keys(S).filter((key) => key.startsWith("staff.aiCalls.")), "staff.aiProblems.latest.calls", "staff.aiProblems.latest.callsLabel"];
    expect(keys.length).toBeGreaterThan(40);
    for (const key of keys) expect(ro[key], key).toBe(S[key]);
  });
});

describe("a member the Owner allowed to read AI work, on the AI problems tab", () => {
  const mountTab = async (api: ReturnType<typeof server>) => { await act(async () => root.render(<AiProblemsPanel client={api.client} catalog={english}/>)); };

  it("opens a latest problem's debate's every AI call, with no Charged column, and closes it", async () => {
    const api = server({ money: false });
    await mountTab(api);
    expect(host.querySelector("[data-ai-problems-calls]")).toBeNull();
    const open = host.querySelector(`[data-ai-problems-calls-open="${DEBATE}"]`)!;
    expect(open.getAttribute("aria-label")).toBe(`Every AI call of debate ${DEBATE}`);
    await press(open);
    expect(api.asked.at(-1)).toEqual({ path: `/v1/admin/ai-calls/${DEBATE}`, search: "", method: "GET" });
    expect(host.querySelector("#sf-ai-problems-calls-t")!.textContent).toBe("Every AI call");
    expect(text("#sf-ai-problems-calls .sf-fact")).toBe(`Debate ${DEBATE}`);
    expect(heads()).not.toContain("Charged");
    // The cache writes are no charge: a member sees them as the Owner does.
    expect(heads()).toContain("Written to cache");
    expect(cells()).toHaveLength(4);
    expect(host.textContent).not.toMatch(/\$\d/u);
    await press(host.querySelector("[data-ai-problems-calls-close]"));
    expect(host.querySelector("[data-ai-problems-calls]")).toBeNull();
  });

  it("holds one reading panel at a time, under the list it was opened from", async () => {
    const api = server({ money: false });
    await mountTab(api);
    await press(host.querySelector(`[data-ai-problems-read-open="${PROBLEM_REPLY}"]`));
    expect(host.querySelector(`#sf-ai-problems-latest [data-ai-problems-read="${PROBLEM_REPLY}"]`)).not.toBeNull();
    await press(host.querySelector(`[data-ai-problems-calls-open="${DEBATE}"]`));
    await press(host.querySelector(`[data-ai-calls-read-open="${REPLY_A}"]`));
    expect(host.querySelectorAll("[data-ai-problems-read]")).toHaveLength(1);
    expect(host.querySelector(`#sf-ai-problems-calls [data-ai-problems-read="${REPLY_A}"]`)).not.toBeNull();
    // Closing the calls takes their reading panel with them.
    await press(host.querySelector("[data-ai-problems-calls-close]"));
    expect(host.querySelectorAll("[data-ai-problems-read]")).toHaveLength(0);
  });
});
