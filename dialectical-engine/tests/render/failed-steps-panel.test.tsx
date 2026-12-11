// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FailedStepsPanel } from "../../apps/ui/components/staff/FailedStepsPanel.js";
import { createFailedStepsClient } from "../../apps/ui/lib/failedStepsApi.js";
import english from "../../apps/ui/messages/en/staff.json";
import { levelLine } from "../../apps/ui/components/staff/failedStepWords.js";
import { CSRF_COOKIE, holdReadableCookies, STAFF_CSRF_COOKIE } from "../support/sessionCookie.js";

beforeEach(() => holdReadableCookies(CSRF_COOKIE, STAFF_CSRF_COOKIE).drop);
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

/**
 * 0196's "Failed steps" on the Team page, through the real client over a fake server: the Owner's list of a public dig's last steps that
 * failed (ids, codes and models only), "Try again" with today's order and "Try again with…" a writer and a checker from the dig's panel.
 */
const DIG = "d1000000-0000-4000-8000-000000000001";
const STEP = {
  dig_run_id: DIG, debate_run_id: "d2000000-0000-4000-8000-000000000002", publication_ref: "d3000000-0000-4000-8000-000000000003", position_ref: "b1",
  pseudonym: "name-1", contributed_at: "2026-11-29T13:25:05.180Z", outcome: "UNAVAILABLE", checked_at: "2026-11-29T13:29:30.100Z",
  levels: [{ update_id: "d4000000-0000-5000-8000-000000000004", step: 0, attempt: 1, taken_at: "2026-11-29T13:29:30.054Z", outcome: "FAILED",
    failure_code: "PATH_REWRITE_CHECK_UNAVAILABLE", recorded_at: "2026-11-29T13:29:30.091Z", rounds: 1, writer: "preview:haiku", checker: "preview:fixture-a" }],
  answers: [], attempts: [],
  failed_calls: [{ call_site_key: "PATH_CLIMB:CHECKER:1:BACKUP", subject: "path-climb:x", model: "preview:deepseek-v4-1-flash-1017", outcome: "FAILED",
    finished_at: "2026-11-29T13:29:29.000Z", reply_ref: null, parse_status: "UNPARSED", maker: "DeepSeek" }],
  charged: { PATH_CLIMB: 4200 }, panel: ["preview:haiku", "preview:fixture-a", "preview:deepseek-v4-1-flash-1017", "preview:qwen"]
};
function server(steps: readonly unknown[] | null) {
  const retries: Array<Record<string, unknown>> = [];
  const fetchImplementation = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input).slice(String(input).indexOf("/v1/")), "http://localhost");
    if (url.pathname === "/v1/admin/failed-steps" && (init?.method ?? "GET") === "GET") {
      return steps === null ? Response.json({ error: "STAFF_REQUEST_REFUSED" }, { status: 403 }) : Response.json({ steps });
    }
    if (url.pathname === `/v1/admin/failed-steps/${DIG}/retry`) {
      retries.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json({ outcome: "OPENED", attempt: 2 });
    }
    return Response.json({ error: "UNEXPECTED" }, { status: 500 });
  }) as typeof fetch;
  return { client: createFailedStepsClient({ fetchImplementation }), retries };
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const mount = async (api: ReturnType<typeof server>) => { await act(async () => root.render(<FailedStepsPanel client={api.client} catalog={english}/>)); };
const button = (label: string) => [...host.querySelectorAll("button")].find((item) => item.textContent?.trim() === label);

describe("the Owner's failed steps", () => {
  it("names a turn of a version the dig's owner sent by its round and its try", () => {
    const level = { update_id: "d4000000-0000-5000-8000-000000000006", step: 0, attempt: 2, round: 3, taken_at: "2026-12-11T10:00:00.000Z", outcome: "FAILED",
      failure_code: "DIG_ROUND_UNWRITTEN", recorded_at: null, rounds: 0, writer: null, checker: null };
    expect(levelLine(level, english, (ref) => ref ?? "none")).toBe("The dig's own write-back, version 3 its owner sent, attempt 2: FAILED, code DIG_ROUND_UNWRITTEN. Writer none, checker none.");
  });

  it("renders nothing for anyone the server refuses", async () => {
    await mount(server(null));
    expect(host.innerHTML).toBe("");
  });

  it("lists which AI wrote, checked and failed, the code and what was charged, and Try again opens the next attempt with today's order", async () => {
    const api = server([STEP]);
    await mount(api);
    expect(host.textContent).toContain("Failed steps");
    expect(host.textContent).toContain("The dig's own write-back, attempt 1: FAILED, code PATH_REWRITE_CHECK_UNAVAILABLE. Writer preview:haiku, checker preview:fixture-a.");
    expect(host.textContent).toContain("PATH_CLIMB:CHECKER:1:BACKUP · preview:deepseek-v4-1-flash-1017 · FAILED · parse UNPARSED");
    expect(host.textContent).toContain("PATH_CLIMB $0.00");
    await act(async () => button("Try again")!.click());
    expect(host.textContent).toContain(english["staff.failedSteps.charge"]);
    await act(async () => [...host.querySelectorAll("[data-failed-step-confirm] button")].find((item) => item.textContent === "Try again")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(api.retries).toEqual([expect.objectContaining({ writer_ref: null, checker_ref: null })]);
    expect(host.textContent).toContain("Attempt 2 is open. The runner takes it on its next pass.");
  });

  it("tells the Team page's tab how many steps wait: those that ended or stand still, not one whose dig is on the page", async () => {
    const still = { ...STEP, dig_run_id: "d1000000-0000-4000-8000-000000000011", outcome: null };
    const above = { ...STEP, dig_run_id: "d1000000-0000-4000-8000-000000000012", outcome: "ALLOWED" };
    await mount(server([STEP, still, above]));
    expect(host.querySelector("[data-failed-steps-panel]")!.getAttribute("data-tab-count")).toBe("2");
  });

  it("names each step in words, leaves out a missing code, and writes what was charged as an amount", async () => {
    const levels = [
      { ...STEP.levels[0]!, failure_code: null },
      { ...STEP.levels[0]!, update_id: "d4000000-0000-5000-8000-000000000005", step: 1, failure_code: "X" },
      { ...STEP.levels[0]!, update_id: "d4000000-0000-5000-8000-000000000006", step: 3, failure_code: "Y" }
    ];
    const answers = [{ update_id: "d4000000-0000-5000-8000-000000000007", outcome: "FAILED", failure_code: null, recorded_at: "2026-11-29T13:29:31.000Z" }];
    await mount(server([{ ...STEP, levels, answers, charged: { calls: 412_000, search: 18_000 } }]));
    const lines = [...host.querySelectorAll("[data-failed-step-levels] li")].map((item) => item.textContent);
    expect(lines).toEqual([
      "The dig's own write-back, attempt 1: FAILED. Writer preview:haiku, checker preview:fixture-a.",
      "The level above, attempt 1: FAILED, code X. Writer preview:haiku, checker preview:fixture-a.",
      "3 levels above, attempt 1: FAILED, code Y. Writer preview:haiku, checker preview:fixture-a.",
      "The main answer: failed."
    ]);
    expect(host.querySelector("[data-failed-step-levels]")!.textContent).not.toContain("—");
    expect(host.querySelector("[data-failed-step-charged]")!.textContent).toBe("Charged for its last step so far: calls $0.41, search $0.02");
  });

  it("Try again with… opens on the dig's own writer and checker, offers checkers of another company only, and re-picks one when the writer changes", async () => {
    const panel = ["openai/gpt-5.2", "openai/gpt-5.2-mini", "anthropic/claude-sonnet-5", "google/gemini-3-pro"];
    const own = { ...STEP.levels[0]!, writer: "openai/gpt-5.2", checker: "google/gemini-3-pro" };
    const api = server([{ ...STEP, panel, levels: [own] }]);
    await mount(api);
    await act(async () => button("Try again with…")!.click());
    const selects = () => [...host.querySelectorAll<HTMLSelectElement>("[data-failed-step-confirm] select")];
    expect(selects().every((select) => select.classList.contains("select") && select.closest(".selWrap") !== null)).toBe(true);
    expect(selects().map((select) => select.value)).toEqual(["openai/gpt-5.2", "google/gemini-3-pro"]);
    expect([...selects()[1]!.options].map((option) => option.value)).toEqual(["anthropic/claude-sonnet-5", "google/gemini-3-pro"]);
    await act(async () => { selects()[0]!.value = "google/gemini-3-pro"; selects()[0]!.dispatchEvent(new Event("change", { bubbles: true })); });
    expect([...selects()[1]!.options].map((option) => option.value)).toEqual(["openai/gpt-5.2", "openai/gpt-5.2-mini", "anthropic/claude-sonnet-5"]);
    expect(selects()[1]!.value).toBe("openai/gpt-5.2");
    const confirm = [...host.querySelectorAll<HTMLButtonElement>("[data-failed-step-confirm] button")].find((item) => item.textContent === "Try again")!;
    expect(confirm.disabled).toBe(false);
    await act(async () => confirm.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(api.retries).toEqual([expect.objectContaining({ writer_ref: "google/gemini-3-pro", checker_ref: "openai/gpt-5.2" })]);
  });

  it("opens on the first pair of different companies when the dig's own two are of one company", async () => {
    const panel = ["preview:fixture-a", "preview:fixture-b", "preview:deepseek-v4-1-flash-1017"];
    const own = { ...STEP.levels[0]!, writer: "preview:fixture-a", checker: "preview:fixture-b" };
    await mount(server([{ ...STEP, panel, levels: [own] }]));
    await act(async () => button("Try again with…")!.click());
    expect([...host.querySelectorAll<HTMLSelectElement>("[data-failed-step-confirm] select")].map((select) => select.value)).toEqual(["preview:fixture-a", "preview:deepseek-v4-1-flash-1017"]);
  });

  it("greys both tries, with a line saying why, while an attempt of the dig is still open", async () => {
    const attempt = { attempt: 2, step: "CLIMB", opened_by: "STAFF", release_key: null, writer_ref: null, checker_ref: null, opened_at: "2026-11-29T14:00:00.000Z", ended_at: null, end_outcome: null };
    await mount(server([{ ...STEP, attempts: [attempt] }]));
    expect(button("Try again")!.disabled).toBe(true);
    expect(button("Try again with…")!.disabled).toBe(true);
    expect(host.querySelector("[data-failed-step-why]")!.textContent).toBe("Attempt 2 is still open. Try again once it has ended.");
  });

  it("with one company in the panel only Try again stays, and the line says why the other is greyed", async () => {
    await mount(server([{ ...STEP, panel: ["preview:fixture-a", "preview:fixture-b"] }]));
    expect(button("Try again")!.disabled).toBe(false);
    expect(button("Try again with…")!.disabled).toBe(true);
    expect(host.querySelector("[data-failed-step-why]")!.textContent).toBe(english["staff.failedSteps.noPair"]);
  });

  it("Try again with… sends the writer and the checker chosen from the dig's panel", async () => {
    const api = server([STEP]);
    await mount(api);
    await act(async () => button("Try again with…")!.click());
    const [writer, checker] = [...host.querySelectorAll<HTMLSelectElement>("[data-failed-step-confirm] select")];
    await act(async () => { writer!.value = "preview:qwen"; writer!.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { checker!.value = "preview:haiku"; checker!.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => [...host.querySelectorAll("[data-failed-step-confirm] button")].find((item) => item.textContent === "Try again")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(api.retries).toEqual([expect.objectContaining({ writer_ref: "preview:qwen", checker_ref: "preview:haiku" })]);
  });

  it("marks a private dig, which has no publication, and offers it Try again", async () => {
    const api = server([{ ...STEP, private: true, publication_ref: null, dig_run_id: DIG }]);
    await mount(api);
    expect(host.querySelector("[data-failed-step-private]")?.textContent).toBe(`Private dig ${DIG} on debate ${STEP.debate_run_id}`);
    // A private dig has no page: its step 0 is its own rewrite, named so.
    expect(host.textContent).toContain("The dig's own rewrite, attempt 1: FAILED, code PATH_REWRITE_CHECK_UNAVAILABLE.");
    expect(host.textContent).not.toContain("The dig's own write-back");
    expect(button("Try again")?.disabled).toBe(false);
  });
});

describe("the failed steps' rows have room between them", () => {
  it("each row keeps a gap above and below, so its buttons never touch the next row's title", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/60-staff.css"), "utf8");
    expect(/\.sf-step\{padding:18px 0\}/u.test(css)).toBe(true);
    await mount(server([STEP]));
    expect(host.querySelector("[data-failed-step]")!.classList.contains("sf-step")).toBe(true);
  });
});
