// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiProblemsPanel } from "../../apps/ui/components/staff/AiProblemsPanel.js";
import { cutOffLine, endedLine, rateLine, refusedLine, rescuedLine, rowRules, tokensLine } from "../../apps/ui/components/staff/aiProblemsWords.js";
import { createAiProblemsClient } from "../../apps/ui/lib/aiProblemsApi.js";
import english from "../../apps/ui/messages/en/staff.json";
import romanian from "../../apps/ui/messages/ro/staff.json";
import { CSRF_COOKIE, holdReadableCookies, STAFF_CSRF_COOKIE } from "../support/sessionCookie.js";

beforeEach(() => holdReadableCookies(CSRF_COOKIE, STAFF_CSRF_COOKIE).drop);
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

/**
 * The Owner's "AI problems" tab on the Team page, through the real client over a fake server: where it goes wrong (one line per
 * step, AI and kind, with the rate, how they ended, the limit and thinking of a cut-off, the rules of a refusal, the money), the
 * latest problem calls with their filters and their debate (private, public, a dig's), and the tasks that ended failed. Every
 * amount here is a made-up small number.
 */
const S = english as Readonly<Record<string, string>>;
const DEBATE = "f1000000-0000-4000-8000-000000000001";
const DIG = "f2000000-0000-4000-8000-000000000002";
const PUBLIC = "f3000000-0000-4000-8000-000000000003";
const PAGE = "f4000000-0000-4000-8000-000000000004";
const REPLY = "f5000000-0000-4000-8000-000000000005";
const REPORT = "f6000000-0000-4000-8000-000000000006";
const WORK = "f7000000-0000-4000-8000-000000000007";
const GLM = "preview:glm-test";
const DEEPSEEK = "preview:deepseek-test";
const ended = (overrides: Partial<Record<"asked_again" | "repaired" | "backup" | "not_answered" | "unknown", number>> = {}) =>
  ({ asked_again: 0, repaired: 0, backup: 0, not_answered: 0, unknown: 0, ...overrides });
const row = (overrides: Record<string, unknown>) => ({
  at: "2026-12-07T21:30:00.000Z", run_id: DEBATE, root_run_id: DEBATE, started_at: "2026-12-07T20:00:00.000Z", plan_tier: "premium", publication_ref: null,
  step: "INVESTIGATION_REPORT:ANSWER_CHECK", name: "Report: answer check", words: "the final report: checking its answer", site: "INVESTIGATION_REPORT:ANSWER_CHECK:1", model: GLM,
  level: "high", kind: "FORM_REFUSED", backup: false, issues: [{ code: "too_big", path: "problem" }], input_tokens: 15_400, output_tokens: 2_200,
  thinking_tokens: 2_048, limit: 32_768, charge_micros: 33, ended: "NOT_ANSWERED", reply_ref: REPLY, ...overrides
});
const RESCUED = Object.freeze({ step: "ENDGAME:ATTACK", name: "Main answer: attack", words: "attacking the main answer, to find where it would fail", model: GLM,
  kind: "RESCUED", levels: ["high"], count: 3, sends: 12, issues: [{ code: "LINE_COPY_MATCHED", count: 3 }, { code: "MARK_IN_TEXT_TOLD", count: 1 }] });
function spanPage(days: number, empty = false) {
  return {
    days, from: days === 30 ? "2026-11-08" : days === 1 ? "2026-12-07" : "2026-12-01", to: "2026-12-07", sends: empty ? 12 : 40, problems: empty ? 0 : 4,
    lines_total: empty ? 0 : 3, reading: false, money: true,
    lines: empty ? [] : [
      { step: "INVESTIGATION_REPORT:ANSWER_CHECK", name: "Report: answer check", words: "the final report: checking its answer", model: GLM, kind: "FORM_REFUSED", levels: ["high"],
        count: 3, sends: 7, ended: ended({ asked_again: 1, not_answered: 2 }), backup_sends: 0, charge_micros: 99, cut_off: null,
        refused: { issues: [{ code: "too_big", path: "problem", count: 2 }, { code: "TEXT_NOT_IN_QUESTION_LANGUAGE", path: "problem", count: 1 }], unrecorded: 1 } },
      { step: "INVESTIGATION_REPORT:ANSWER_CHECK", name: "Report: answer check", words: "the final report: checking its answer", model: DEEPSEEK, kind: "CUT_OFF", levels: ["high", "low"],
        count: 2, sends: 6, ended: ended({ not_answered: 2 }), backup_sends: 2, charge_micros: 11_000,
        cut_off: { limit: 8_192, most_thinking: { thinking_tokens: 8_192, limit: 8_192 } }, refused: null },
      { step: "NEW_STEP:THING", name: null, words: null, model: GLM, kind: "NO_ANSWER", levels: [], count: 1, sends: 0, ended: ended({ unknown: 1 }), backup_sends: 0,
        charge_micros: 0, cut_off: null, refused: null }
    ],
    latest: empty ? [] : [
      row({}),
      row({ at: "2026-12-07T21:20:00.000Z", model: DEEPSEEK, kind: "CUT_OFF", backup: true, issues: null, site: "INVESTIGATION_REPORT:ANSWER_CHECK:1:BACKUP",
        thinking_tokens: 8_192, limit: 8_192, output_tokens: 8_192, charge_micros: 5_500 }),
      row({ at: "2026-12-07T21:10:00.000Z", run_id: DIG, root_run_id: DEBATE, step: "PATH_REWRITE:WRITER", name: "Dig: path rewrite", words: "a dig: rewriting its path", kind: "CUT_OFF",
        issues: null, ended: "BACKUP", reply_ref: null }),
      row({ at: "2026-12-07T21:00:00.000Z", run_id: PUBLIC, root_run_id: PUBLIC, publication_ref: PAGE, plan_tier: "free", step: "NEW_STEP:THING", name: null, words: null,
        site: null, kind: "NO_ANSWER", level: null, issues: null, input_tokens: null, output_tokens: null, thinking_tokens: null, limit: null, charge_micros: null,
        ended: "UNKNOWN", reply_ref: null })
    ],
    tasks: {
      reports: { count: empty ? 0 : 1, newest: empty ? [] : [{ report_id: REPORT, root_run_id: DEBATE, version: 2, failure_code: "STORY_CHECK_UNAVAILABLE", at: "2026-12-07T22:00:00.000Z" }] },
      stories: { count: 0, newest: [] },
      debates: { count: empty ? 0 : 1, newest: empty ? [] : [{ work_item_id: WORK, run_id: PUBLIC, reason: null, started_at: "2026-12-07T19:00:00.000Z" }] }
    }
  };
}
/** A member the Owner allowed to read AI work: the same page with no charge in it. */
function readerPage(days: number) {
  const page = spanPage(days);
  return { ...page, money: false, lines: page.lines.map((line) => ({ ...line, charge_micros: null })),
    latest: page.latest.map((row) => ({ ...row, charge_micros: null })) };
}
function server({ refused = false, later, empty = false, reader = false, rescued }: { refused?: boolean; later?: number; empty?: boolean; reader?: boolean; rescued?: readonly object[] } = {}) {
  const asked: string[] = [];
  const fetchImplementation = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input).slice(String(input).indexOf("/v1/")), "http://localhost");
    asked.push(`${url.pathname}${url.search}`);
    if (refused) return Response.json({ error: "STAFF_REQUEST_REFUSED" }, { status: 403 });
    const days = Number(url.searchParams.get("days"));
    if (url.pathname === "/v1/admin/ai-problems" && later !== undefined && days !== 7) {
      return Response.json({ error: later === 503 ? "STAFF_UNAVAILABLE" : "STAFF_REQUEST_REFUSED" }, { status: later });
    }
    if (url.pathname === "/v1/admin/ai-problems") return Response.json({ ...(reader ? readerPage(days) : spanPage(days, empty || days === 1)), ...(rescued === undefined ? {} : { rescued }) });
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
/** A step's cell as its text reads: the short name, then the long words a screen reader is given after it. */
const REPORT_CHECK = "Report: answer check (the final report: checking its answer)";
const PATH_REWRITE = "Dig: path rewrite (a dig: rewriting its path)";
/** Under each latest problem's debate, the button that opens that debate's every AI call (0236). */
const CALLS = S["staff.aiProblems.latest.calls"]!;
const cells = (table: string) => [...host.querySelectorAll(`${table} tbody tr`)].map((line) => [...line.querySelectorAll("td")].map((cell) => cell.textContent));
async function pick(id: string, value: string) {
  const select = host.querySelector<HTMLSelectElement>(`#${id}`)!;
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
}

describe("the Owner's AI problems", () => {
  it("shows a member the Owner allowed to read AI work no Charged column and no amount", async () => {
    await mount(server({ reader: true }));
    const heads = (table: string) => [...host.querySelectorAll(`${table} thead th`)].map((cell) => cell.textContent);
    for (const table of ["[data-ai-problems-lines]", "[data-ai-problems-rows]"]) {
      expect(heads(table), table).not.toContain(S["staff.aiProblems.col.charged"]);
      expect(cells(table).every((row) => row.length === heads(table).length), table).toBe(true);
    }
    expect(host.textContent).not.toMatch(/\$\d/u);
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount(server());
    expect([...host.querySelectorAll("[data-ai-problems-rows] thead th")].map((cell) => cell.textContent)).toContain(S["staff.aiProblems.col.charged"]);
  });

  it("renders nothing for anyone the server refuses", async () => {
    await mount(server({ refused: true }));
    expect(host.innerHTML).toBe("");
  });

  it("where it goes wrong: one line per step, AI and kind, the worst first, with the rate, how they ended, the detail and the money", async () => {
    const api = server();
    await mount(api);
    expect(api.asked).toEqual(["/v1/admin/ai-problems?days=7"]);
    expect(host.querySelector("#sf-ai-problems-t")!.textContent).toBe("AI problems");
    expect(text("#sf-ai-problems .sf-hint")).toBe(S["staff.aiProblems.hint"]);
    expect(text("#sf-ai-problems .sf-hint")).toContain("Ids, codes and models only, never the person's words.");
    expect(text("[data-ai-problems-span]")).toBe("From 1 Dec 2026 to 7 Dec 2026, in UTC days");
    expect(text("[data-ai-problems-figure=problems]")).toBe("AI calls with a problem4");
    expect(text("[data-ai-problems-figure=calls]")).toBe("All AI calls40");
    expect(text("[data-ai-problems-figure=share]")).toBe("Share with a problem10%");
    expect([...host.querySelectorAll("[data-ai-problems-lines] th")].map((cell) => cell.textContent)).toEqual(
      ["Step", "AI", "Thinking", "Problem", "How it ended", "Of its calls", "Detail", "Charged"]);
    expect(cells("[data-ai-problems-lines]")).toEqual([
      [REPORT_CHECK, GLM, "high", "Refused by its check", "same AI asked again: 1 · never answered: 2", "3 of 7 (42.9%)",
        "too_big at problem (2) · TEXT_NOT_IN_QUESTION_LANGUAGE at problem (1) · not recorded (1)", "$0.000099"],
      [REPORT_CHECK, DEEPSEEK, "high, low", "Cut off (2 as a backup)", "never answered: 2", "2 of 6 (33.3%)",
        "Limit 8,192 tokens · at most 100% of it thinking (8,192 of 8,192)", "$0.0110"],
      // A step the server has no name for is shown by its code, never dropped.
      ["NEW_STEP:THING", GLM, "—", "No answer", "not known: 1", "1 of 0", "—", "$0.00"]
    ]);
    expect(text("[data-ai-problems-legend]")).toContain("Cut off: the reply stopped at its output limit.");
    expect(host.querySelector("[data-ai-problems-more]")).toBeNull();
  });

  it("the replies the site put right: a line of their own after the problems', with what was put right and no charge; also when nothing went wrong", async () => {
    const line = ["Main answer: attack (attacking the main answer, to find where it would fail)", GLM, "high", S["staff.aiProblems.kind.RESCUED"],
      S["staff.aiProblems.rescuedEnded"], "3 of 12 (25%)", "LINE_COPY_MATCHED (3) · MARK_IN_TEXT_TOLD (1)"];
    await mount(server({ rescued: [RESCUED] }));
    expect(cells("[data-ai-problems-lines]")).toHaveLength(4);
    expect(cells("[data-ai-problems-lines]").at(-1)).toEqual([...line, "—"]);
    expect(host.textContent).toContain(S["staff.aiProblems.legend.rescued"]);
    await act(async () => root.unmount()); root = createRoot(host);
    await mount(server({ rescued: [RESCUED], empty: true }));
    expect(cells("[data-ai-problems-lines]")).toEqual([[...line, "—"]]);
    await act(async () => root.unmount()); root = createRoot(host);
    await mount(server({ rescued: [RESCUED], reader: true }));
    expect(cells("[data-ai-problems-lines]").at(-1)).toEqual(line);
  });

  it("names a step by its short name on one line, with its long words as the hover hint and for a screen reader", async () => {
    await mount(server());
    const first = host.querySelector("[data-ai-problems-lines] tbody tr td")!;
    const hint = first.querySelector<HTMLElement>("[data-step-hint]")!;
    expect(hint.getAttribute("data-step-hint")).toBe("INVESTIGATION_REPORT:ANSWER_CHECK");
    expect(hint.title).toBe("the final report: checking its answer");
    expect(hint.firstChild!.textContent).toBe("Report: answer check");
    expect(hint.querySelector(".srOnly")!.textContent).toBe(" (the final report: checking its answer)");
    // The same name and hint on a row of the latest problems; a step with no name and no words has no hint.
    const rows = [...host.querySelectorAll("[data-ai-problems-rows] tbody tr")].map((line) => line.querySelectorAll("td")[2]!);
    expect(rows[0]!.querySelector<HTMLElement>("[data-step-hint]")!.title).toBe("the final report: checking its answer");
    expect(rows[3]!.querySelector("[data-step-hint]")).toBeNull();
    // The table keeps its columns: the hint is inside the step's cell, never a cell of its own.
    expect(cells("[data-ai-problems-lines]").every((line) => line.length === 8)).toBe(true);
  });

  it("the latest problems: time in UTC, the debate by id, date and plan, a public page's link, a dig's own id, the rules, the tokens and the ids on expand", async () => {
    await mount(server());
    expect(text("#sf-ai-problems-latest .sf-hint")).toBe(S["staff.aiProblems.latest.hint"]);
    const rows = cells("[data-ai-problems-rows]");
    expect(rows).toHaveLength(4);
    expect(rows[0]!.slice(0, 10)).toEqual(["7 Dec 2026, 21:30", `f1000000 · 7 Dec 2026 · Paid${CALLS}`, REPORT_CHECK, GLM, "high",
      "Refused by its check", "too_big at problem", "15,400 / 2,200 / 2,048 / 32,768", "$0.000033", "Never answered"]);
    expect(rows[1]!.slice(5, 10)).toEqual(["Cut off (as a backup)", "—", "15,400 / 8,192 / 8,192 / 8,192", "$0.0055", "Never answered"]);
    expect(rows[2]![1]).toBe(`f1000000 · 7 Dec 2026 · Paid · in dig f2000000${CALLS}`);
    expect(rows[2]![9]).toBe("A backup AI answered");
    expect(rows[3]!.slice(1, 10)).toEqual([`f3000000 · 7 Dec 2026 · Free · public page${CALLS}`, "NEW_STEP:THING", GLM, "—", "No answer", "—", "— / — / — / —", "—", "Not known"]);
    expect(host.querySelector<HTMLAnchorElement>("[data-ai-problems-public]")!.getAttribute("href")).toBe(`/public/debate/${PAGE}`);
    // No title, no words of the debate: only ids, dates and the plan.
    const ids = host.querySelectorAll("[data-ai-problems-ids]");
    expect(ids[0]!.textContent).toContain("Call site: INVESTIGATION_REPORT:ANSWER_CHECK:1");
    expect(ids[0]!.querySelector("[data-ai-problems-reply]")!.textContent).toBe(`Stored reply: ${REPLY}`);
    expect(ids[2]!.querySelector("[data-ai-problems-reply]")!.textContent).toBe("No stored reply");
    expect(ids[3]!.textContent).not.toContain("Call site");
  });

  it("filters the latest problems by kind, by AI and by step, on the page, and says so when none is left", async () => {
    const api = server();
    await mount(api);
    expect([...host.querySelectorAll<HTMLOptionElement>("#ai-problems-kind option")].map((option) => option.textContent)).toEqual(["All", "Cut off", "Refused by its check", "No answer"]);
    expect([...host.querySelectorAll<HTMLOptionElement>("#ai-problems-model option")].map((option) => option.textContent)).toEqual(["All", DEEPSEEK, GLM]);
    expect([...host.querySelectorAll<HTMLOptionElement>("#ai-problems-step option")].map((option) => option.textContent)).toEqual(
      ["All", "Dig: path rewrite", "NEW_STEP:THING", "Report: answer check"]);
    await pick("ai-problems-kind", "CUT_OFF");
    expect(cells("[data-ai-problems-rows]").map((line) => line[2])).toEqual([REPORT_CHECK, PATH_REWRITE]);
    await pick("ai-problems-model", DEEPSEEK);
    expect(cells("[data-ai-problems-rows]")).toHaveLength(1);
    await pick("ai-problems-step", "PATH_REWRITE:WRITER");
    expect(host.querySelector("[data-ai-problems-rows]")).toBeNull();
    expect(text("[data-ai-problems-latest-none]")).toBe("No AI call matches these choices.");
    await pick("ai-problems-model", "");
    expect(cells("[data-ai-problems-rows]")).toHaveLength(1);
    // The filters are the page's own: nothing more was asked of the server.
    expect(api.asked).toEqual(["/v1/admin/ai-problems?days=7"]);
  });

  it("the tasks that ended failed: each source's count, the newest with ids and codes, and the Failed steps tab for digs", async () => {
    await mount(server());
    expect(text("[data-ai-problems-digs]")).toBe("Digs that failed are on the Failed steps tab.");
    expect(host.querySelector<HTMLAnchorElement>("[data-ai-problems-digs] a")!.getAttribute("href")).toBe("?tab=failed");
    expect(text("[data-ai-problems-count=reports]")).toBe("Report versions that ended failed: 1");
    expect(cells("[data-ai-problems-reports]")).toEqual([["7 Dec 2026, 22:00", "f6000000", "f1000000", "2", "STORY_CHECK_UNAVAILABLE"]]);
    expect(text("[data-ai-problems-count=stories]")).toBe("Stories that ended failed: 0");
    expect(host.querySelector("[data-ai-problems-stories]")).toBeNull();
    expect(cells("[data-ai-problems-debates]")).toEqual([["7 Dec 2026, 19:00", "f3000000", "no code"]]);
  });

  it("offers today, the last 7 and the last 30 days; says so plainly when a span holds no problem", async () => {
    const api = server();
    await mount(api);
    const select = host.querySelector<HTMLSelectElement>("#ai-problems-days")!;
    expect([...select.options].map((option) => option.textContent)).toEqual(["Today", "The last 7 days", "The last 30 days"]);
    expect(select.value).toBe("7");
    await pick("ai-problems-days", "30");
    expect(text("[data-ai-problems-span]")).toBe("From 8 Nov 2026 to 7 Dec 2026, in UTC days");
    await pick("ai-problems-days", "1");
    expect(api.asked).toEqual(["/v1/admin/ai-problems?days=7", "/v1/admin/ai-problems?days=30", "/v1/admin/ai-problems?days=1"]);
    expect(text("[data-ai-problems-empty]")).toBe("No AI problems today.");
    expect(host.querySelector("[data-ai-problems-lines]")).toBeNull();
    expect(host.querySelector("[data-ai-problems-latest]")).toBeNull();
    expect(host.querySelector("[data-ai-problems-tasks]")).not.toBeNull();
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount(server({ empty: true }));
    expect(text("[data-ai-problems-empty]")).toBe("No AI problems in the last 7 days.");
  });

  it("keeps the last answer and says so when a later read could not be finished; a later refusal takes the tab away", async () => {
    await mount(server({ later: 503 }));
    await pick("ai-problems-days", "30");
    expect(text("[data-ai-problems-said]")).toBe(S["staff.aiProblems.failed"]);
    expect(text("[data-ai-problems-span]")).toBe("From 1 Dec 2026 to 7 Dec 2026, in UTC days");
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount(server({ later: 403 }));
    await pick("ai-problems-days", "30");
    expect(host.innerHTML).toBe("");
  });

  it("the Romanian catalogue holds every key of the tab, with the same English words until it is translated", () => {
    const ro = romanian as Readonly<Record<string, string>>;
    const keys = Object.keys(S).filter((key) => key.startsWith("staff.aiProblems."));
    expect(keys.length).toBeGreaterThan(80);
    for (const key of keys) expect(ro[key], key).toBe(S[key]);
  });
});

describe("the AI problems words", () => {
  it("writes a rate, how a line ended, a cut-off's limit and thinking, a refusal's rules and a send's tokens", () => {
    expect(rateLine("en", english, 3, 7)).toBe("3 of 7 (42.9%)");
    expect(rateLine("en", english, 1, 0)).toBe("1 of 0");
    expect(endedLine("en", english, ended({ asked_again: 2, backup: 1, not_answered: 1_200 }))).toBe("same AI asked again: 2 · a backup AI answered: 1 · never answered: 1,200");
    expect(cutOffLine("en", english, { limit: 32_768, most_thinking: { thinking_tokens: 8_192, limit: 32_768 } })).toBe("Limit 32,768 tokens · at most 25% of it thinking (8,192 of 32,768)");
    expect(cutOffLine("en", english, { limit: null, most_thinking: null })).toBe("thinking not reported");
    expect(refusedLine("en", english, { issues: [{ code: "unrecognized_keys", path: null, count: 4 }], unrecorded: 0 })).toBe("unrecognized_keys (4)");
    expect(rowRules(english, { kind: "FORM_REFUSED", issues: null })).toBe("not recorded");
    expect(rescuedLine("en", english, { issues: [{ code: "LINE_COPY_MATCHED", count: 1_200 }] })).toBe("LINE_COPY_MATCHED (1,200)");
    expect(rowRules(english, { kind: "NO_ANSWER", issues: null })).toBe("—");
    expect(rowRules(english, { kind: "FORM_REFUSED", issues: [{ code: "custom", path: "?.0" }, { code: "PARSE_FAILED", path: null }] })).toBe("custom at ?.0 · PARSE_FAILED");
    expect(tokensLine("en", { input_tokens: 15_500, output_tokens: null, thinking_tokens: 0, limit: 8_192 })).toBe("15,500 / — / 0 / 8,192");
  });
});
