// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FailedStepsPanel } from "../../apps/ui/components/staff/FailedStepsPanel.js";
import { createFailedStepsClient } from "../../apps/ui/lib/failedStepsApi.js";
import english from "../../apps/ui/messages/en/staff.json";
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
  failed_calls: [{ call_site_key: "PATH_CLIMB:CHECKER:1:BACKUP", subject: "path-climb:x", model: "preview:deepseek-v4-1-flash", outcome: "FAILED",
    finished_at: "2026-11-29T13:29:29.000Z", reply_ref: null, parse_status: "UNPARSED", maker: "DeepSeek" }],
  charged: { PATH_CLIMB: 4200 }, panel: ["preview:haiku", "preview:fixture-a", "preview:deepseek-v4-1-flash", "preview:qwen"]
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
  it("renders nothing for anyone the server refuses", async () => {
    await mount(server(null));
    expect(host.innerHTML).toBe("");
  });

  it("lists which AI wrote, checked and failed, the code and what was charged, and Try again opens the next attempt with today's order", async () => {
    const api = server([STEP]);
    await mount(api);
    expect(host.textContent).toContain("Failed steps");
    expect(host.textContent).toContain("Step 0, attempt 1: FAILED, code PATH_REWRITE_CHECK_UNAVAILABLE. Writer preview:haiku, checker preview:fixture-a.");
    expect(host.textContent).toContain("PATH_CLIMB:CHECKER:1:BACKUP · preview:deepseek-v4-1-flash · FAILED · parse UNPARSED");
    expect(host.textContent).toContain("PATH_CLIMB 4200");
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
});
