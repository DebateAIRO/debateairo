// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiCostPanel } from "../../apps/ui/components/staff/AiCostPanel.js";
import { firstId, formatCost, planWords } from "../../apps/ui/components/staff/aiCostWords.js";
import { createAiCostClient } from "../../apps/ui/lib/aiCostApi.js";
import english from "../../apps/ui/messages/en/staff.json";
import { CSRF_COOKIE, holdReadableCookies, STAFF_CSRF_COOKIE } from "../support/sessionCookie.js";

beforeEach(() => holdReadableCookies(CSRF_COOKIE, STAFF_CSRF_COOKIE).drop);
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

/**
 * The Owner's "AI cost" tab on the Team page, through the real client over a fake server: the recent debates with the
 * dearest listed, the charges outside any debate, each vendor by month, one debate taken apart by part, step and model, and what
 * the debates of the last 30 days were expected to take beside what they took. Every amount here is a made-up small number.
 */
const DEBATE = "c1000000-0000-4000-8000-000000000001";
const STORY = "c2000000-0000-4000-8000-000000000002";
const DIG = "c3000000-0000-4000-8000-000000000003";
const PUBLIC = "c4000000-0000-4000-8000-000000000004";
const OTHER = "c5000000-0000-4000-8000-000000000005";
const UNKNOWN = "c6000000-0000-4000-8000-000000000006";
const sums = (charge_micros: number, charges: number, listed = charges) => ({
  charge_micros, charges, input_tokens: 1000 * charges, output_tokens: 200 * charges, cached_input_tokens: 0, cached_reported_charges: 0,
  list_micros: listed === 0 ? 0 : Math.round(charge_micros * 1.25), listed_charge_micros: listed === 0 ? 0 : charge_micros, listed_charges: listed, fallback_charges: 0
});
const line = (root_run_id: string, charge_micros: number, plan_tier: string | null, digs: number) => ({
  root_run_id, started_at: "2026-11-30T10:00:00.000Z", plan_tier, publication_ref: null, digs, charge_micros, charges: 9,
  list_micros: charge_micros, listed_charge_micros: charge_micros, listed_charges: 9,
  site_paid_micros: digs > 0 ? 12_345 : 0, site_paid_charges: digs > 0 ? 2 : 0
});
function spanPage(days: number) {
  return {
    days, from: days === 30 ? "2026-11-04" : "2026-11-27", to: "2026-12-03",
    total: { charge_micros: days === 30 ? 7_654_321 : 1_234_567, charges: 120, site_paid_micros: 45_600, site_paid_charges: 7 },
    debates: { count: 2, median_micros: 41_000, ninetieth_micros: 380_000, dearest: [line(DEBATE, 412_345, "premium", 2), line(OTHER, 25_000, "classroom", 0)] },
    outside: [{ source: "START_LISTS", name: "Debate: start lists", words: "The small AIs before Start", charge_micros: 3_100, charges: 4 }, { source: "PUBLICATION_CHECK", name: null, words: null, charge_micros: 900, charges: 1 }],
    vendors: [{ month: "2026-11", vendor: "vendor-a", charge_micros: 1_000_000, charges: 80 }, { month: "2026-12", vendor: "vendor-b", charge_micros: 234_567, charges: 40 }]
  };
}
function debate(listed: boolean) {
  const total = listed
    ? { ...sums(412_345, 30, 24), list_micros: 500_000, listed_charge_micros: 400_000, fallback_charges: 2, cached_input_tokens: 6_000, cached_reported_charges: 20 }
    : sums(412_345, 30, 0);
  return {
    root_run_id: DEBATE, started_at: "2026-11-30T10:00:00.000Z", plan_tier: "premium", publication_ref: listed ? PUBLIC : null, total,
    parts: [
      { kind: "DEBATE", run_id: DEBATE, started_at: "2026-11-30T10:00:00.000Z", public_dig: false, ...sums(300_000, 20, listed ? 20 : 0) },
      { kind: "STORY", run_id: STORY, started_at: "2026-11-30T10:05:00.000Z", public_dig: false, ...sums(12_345, 2, 0) },
      { kind: "DIG", run_id: DIG, started_at: "2026-11-30T11:00:00.000Z", public_dig: true, ...sums(100_000, 8, listed ? 4 : 0) }
    ],
    steps: [
      { code: "PATH_WRITE", name: "Path: writing", words: "Writing the paths", ...sums(250_000, 10, 0) },
      { code: "PATH_CHECK:TINY", name: null, words: null, ...sums(37, 1, 0) }
    ],
    models: [{ provider_ref: "vendor-a:model-one", maker: "Maker One", model_id: "model-one", ...sums(412_308, 29, 0) }],
    unanswered: { charge_micros: listed ? 1_500 : 0, charges: listed ? 1 : 0 },
    site_paid: { charge_micros: listed ? 100_000 : 0, charges: listed ? 8 : 0 }
  };
}
/** The debate's one AI call, as GET /v1/admin/ai-calls/{ref} answers the Owner. */
function callsPage() {
  return {
    root_run_id: DEBATE, runs: [{ run_id: DEBATE, parent_run_id: null, started_at: "2026-11-30T10:00:00.000Z", public_dig: false }],
    calls: 1, problems: 0, only_problems: false, next: null, reading: false, money: true,
    rows: [{ sequence: 7, run_id: DEBATE, started_at: "2026-11-30T10:01:00.000Z", finished_at: "2026-11-30T10:01:30.000Z", step: "PATH_WRITE",
      name: "Path: writing", words: "Writing the paths", site: "PATH_WRITE:1", model: "vendor-a:model-one", level: "high", outcome: "OK", kind: null,
      second_send: false, backup: false, repair: false, input_tokens: 1000, output_tokens: 200, thinking_tokens: 0, cached_tokens: 0,
      cache_write_tokens: 0, limit: 8192, charge_micros: 412_308, reply_ref: null }],
    // 0242's late repeats, which the AI problems tab shows; under the AI cost tab "Paid by the site" already covers them.
    site: { charge_micros: 3_000, charges: 1 }
  };
}
/** What the debates of the last 30 days were expected to take and took (0243): one measured, one first estimate still running. */
function expectedPage(finished = true) {
  return {
    from: "2026-11-04", to: "2026-12-03", debates: 2,
    rows: [
      { run_id: DEBATE, recorded_at: "2026-12-02T10:00:00.000+00:00", dig: false, basis: "MEASURED", measured_runs: 7, typical_micros: 33_000,
        low_micros: 26_400, high_micros: 41_250, took_micros: 36_300, state: "FINISHED" },
      { run_id: DIG, recorded_at: "2026-12-01T10:00:00.000+00:00", dig: true, basis: "FIRST", measured_runs: 0, typical_micros: 22_000,
        low_micros: 16_500, high_micros: 39_600, took_micros: 11_000, state: "RUNNING" }
    ],
    summary: finished ? { finished: 1, median_took_over_typical: 1.1, above_high: 0, first: 0 }
      : { finished: 0, median_took_over_typical: null, above_high: 0, first: 0 }
  };
}
function server({ refused = false, listed = true, later, expected = "ok" }: { refused?: boolean; listed?: boolean; later?: number;
  expected?: "ok" | "none-finished" | "fails" } = {}) {
  const asked: string[] = [];
  const fetchImplementation = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input).slice(String(input).indexOf("/v1/")), "http://localhost");
    asked.push(`${url.pathname}${url.search}`);
    if (refused) return Response.json({ error: "STAFF_REQUEST_REFUSED" }, { status: 403 });
    // `later`: the status every read of a span other than the first 7 days answers with.
    if (url.pathname === "/v1/admin/ai-cost" && later !== undefined && url.searchParams.get("days") !== "7") {
      return Response.json({ error: later === 503 ? "STAFF_UNAVAILABLE" : "STAFF_REQUEST_REFUSED" }, { status: later });
    }
    if (url.pathname === "/v1/admin/ai-cost") return Response.json(spanPage(Number(url.searchParams.get("days"))));
    if (url.pathname === "/v1/admin/ai-cost/expected") {
      return expected === "fails" ? Response.json({ error: "STAFF_UNAVAILABLE" }, { status: 503 }) : Response.json(expectedPage(expected === "ok"));
    }
    if (url.pathname === `/v1/admin/ai-cost/debate/${DEBATE}` || url.pathname === `/v1/admin/ai-cost/debate/${PUBLIC}`) return Response.json(debate(listed));
    if (url.pathname.startsWith("/v1/admin/ai-cost/debate/")) return Response.json({ error: "NOT_FOUND" }, { status: 404 });
    // Every AI call of the debate shown, under its sums (0236; its own render test is tests/render/ai-calls-table.test.tsx).
    if (url.pathname === `/v1/admin/ai-calls/${DEBATE}`) return Response.json(callsPage());
    return Response.json({ error: "UNEXPECTED" }, { status: 500 });
  }) as typeof fetch;
  return { client: createAiCostClient({ fetchImplementation }), asked };
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const mount = async (api: ReturnType<typeof server>) => { await act(async () => root.render(<AiCostPanel client={api.client} catalog={english}/>)); };
const text = (selector: string) => host.querySelector(selector)?.textContent ?? "";
const cells = (table: string) => [...host.querySelectorAll(`${table} tbody tr`)].map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent));
async function paste(value: string) {
  const input = host.querySelector<HTMLInputElement>("#ai-cost-ref")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

describe("the Owner's AI cost", () => {
  it("renders nothing for anyone the server refuses", async () => {
    await mount(server({ refused: true }));
    expect(host.innerHTML).toBe("");
  });

  it("shows the three groups: one debate, the recent debates with the dearest and the charges outside any debate, and each vendor by month", async () => {
    const api = server();
    await mount(api);
    // The span first; once it says this is the Owner, the expected figures' comparison, once.
    expect(api.asked).toEqual(["/v1/admin/ai-cost?days=7", "/v1/admin/ai-cost/expected"]);
    expect(host.textContent).toContain("One debate");
    expect(host.querySelector("label[for=ai-cost-ref]")!.textContent).toBe("Paste a debate's link or its id");
    expect(host.textContent).toContain("Recent debates");
    expect(text("[data-ai-cost-figure=total]")).toContain("$1.23");
    expect(text("[data-ai-cost-figure=charges]")).toBe("AI calls and web searches120");
    expect(text("[data-ai-cost-figure=sitePaid]")).toBe("Paid by the site$0.0456");
    const hint = "What would have counted in a person's quota and the site took over: calls given back when a debate was ended or set aside, calls bought or tried again, and an answer removed after its safety check.";
    expect(text("[data-ai-cost-site-paid-hint]")).toBe(hint);
    expect(host.querySelector<HTMLElement>("[data-ai-cost-figure=sitePaid] dt")!.title).toBe(hint);
    expect(text("[data-ai-cost-figure=usual]")).toBe("A usual debate$0.0410");
    expect(text("[data-ai-cost-figure=dear]")).toBe("A dear one (9 in 10 cost less)$0.3800");
    expect(cells("[data-ai-cost-dearest]")).toEqual([
      ["30 Nov 2026", "c1000000", "Paid", "2", "$0.4123", "$0.0123", "9", "Show"],
      ["30 Nov 2026", "c5000000", "classroom", "0", "$0.0250", "$0.00", "9", "Show"]
    ]);
    expect(host.textContent).toContain("These charges belong to a person, not to one debate.");
    // A step's cell: its short name, then its long words for a screen reader; the words are its hover hint too.
    expect(cells("[data-ai-cost-outside]")).toEqual([["Debate: start lists (The small AIs before Start)", "$0.0031", "4"], ["PUBLICATION_CHECK", "$0.0009", "1"]]);
    expect(host.querySelector<HTMLElement>("[data-ai-cost-outside] [data-step-hint=START_LISTS]")!.title).toBe("The small AIs before Start");
    expect(host.textContent).toContain("By vendor, by month");
    expect(host.textContent).toContain("to hold against that vendor's invoice");
    expect(cells("[data-ai-cost-vendor-table]")).toEqual([["November 2026", "vendor-a", "$1.00", "80"], ["December 2026", "vendor-b", "$0.2346", "40"]]);
  });

  it("takes a pasted link apart: what the debate is, its total, the list-price line, by part, by step and by model, the cache and the calls never answered", async () => {
    const api = server();
    await mount(api);
    await paste(`Look at https://example.test/public/debate/${PUBLIC} please`);
    expect(api.asked).toContain(`/v1/admin/ai-cost/debate/${PUBLIC}`);
    const shown = host.querySelector(`[data-ai-cost-shown="${DEBATE}"]`)!;
    expect(shown.textContent).toContain(`Debate ${DEBATE}`);
    expect(text("[data-ai-cost-plan]")).toBe("PlanPaid");
    expect(text("[data-ai-cost-total]")).toBe("Total$0.4123");
    expect(text("[data-ai-cost-site-paid]")).toBe("Paid by the site$0.1000");
    expect(host.querySelector<HTMLAnchorElement>("[data-ai-cost-public]")!.getAttribute("href")).toBe(`/public/debate/${PUBLIC}`);
    const list = text("[data-ai-cost-list]");
    expect(list).toContain("At list price these AI calls and web searches would have cost $0.5000. They were charged $0.4000, 20% less.");
    expect(list).toContain("A list price is known for 24 of these 30 AI calls and web searches.");
    expect(list).toContain("Charged at list price because the vendor's own figure could not be used: 2.");
    expect(cells("[data-ai-cost-parts]")).toEqual([
      ["The debate", "c1000000", "$0.3000", "20", "72.8%"],
      ["The story", "c2000000", "$0.0123", "2", "3%"],
      ["Public dig", "c3000000", "$0.1000", "8", "24.3%"]
    ]);
    expect([...host.querySelectorAll("[data-ai-cost-steps] tbody tr")].map((row) => row.querySelector("td")!.textContent)).toEqual(["Path: writing (Writing the paths)", "PATH_CHECK:TINY"]);
    const hint = host.querySelector<HTMLElement>("[data-ai-cost-steps] [data-step-hint=PATH_WRITE]")!;
    expect([hint.title, hint.firstChild!.textContent]).toEqual(["Writing the paths", "Path: writing"]);
    expect(host.querySelector("[data-ai-cost-steps] [data-step-hint=\"PATH_CHECK:TINY\"]")).toBeNull();
    expect(text("[data-ai-cost-models] tbody")).toContain("vendor-a:model-one");
    expect(text("[data-ai-cost-cache]")).toBe("The vendors had already seen 20% of the input tokens. 20 of the 30 AI calls and web searches report this; the others count as not seen.");
    expect(text("[data-ai-cost-unanswered]")).toBe("AI calls sent and never answered: 1, costing $0.0015. They are in every sum above.");
    // Under the sums, every AI call of the debate, asked by its root's id.
    expect(api.asked).toContain(`/v1/admin/ai-calls/${DEBATE}`);
    expect(shown.textContent).toContain("Every AI call");
    expect(text(`[data-ai-calls="${DEBATE}"] [data-ai-calls-count]`)).toBe("Showing 1 of 1 AI calls, in the order they ended.");
    // One site figure only: the calls table's late-repeats line is left out here.
    expect(host.querySelector("[data-ai-calls-site]")).toBeNull();
  });

  it("leaves the list-price line, the cache and the unanswered line out when there is nothing to say", async () => {
    await mount(server({ listed: false }));
    await paste(DEBATE);
    expect(host.querySelector(`[data-ai-cost-shown="${DEBATE}"]`)).not.toBeNull();
    expect(host.querySelector("[data-ai-cost-list]")).toBeNull();
    expect(host.querySelector("[data-ai-cost-cache]")).toBeNull();
    expect(host.querySelector("[data-ai-cost-unanswered]")).toBeNull();
    expect(host.querySelector("[data-ai-cost-public]")).toBeNull();
    // What the site paid is always shown beside the total, zero as any other zero amount.
    expect(text("[data-ai-cost-site-paid]")).toBe("Paid by the site$0.00");
  });

  it("says so in a plain sentence when no debate has the id, and when the pasted text holds no id", async () => {
    const api = server();
    await mount(api);
    await paste(UNKNOWN);
    expect(api.asked).toContain(`/v1/admin/ai-cost/debate/${UNKNOWN}`);
    expect(text("[data-ai-cost-said]")).toBe("No debate, dig or public page has this id.");
    await paste("not an id at all");
    expect(text("[data-ai-cost-said]")).toBe("There is no id in what you pasted. Paste the debate's link or its id.");
    expect(api.asked.filter((asked) => asked.includes("/debate/"))).toHaveLength(1);
  });

  it("reads again when 30 days are chosen", async () => {
    const api = server();
    await mount(api);
    const select = host.querySelector<HTMLSelectElement>("#ai-cost-days")!;
    expect([...select.options].map((option) => option.textContent)).toEqual(["The last 7 days", "The last 30 days", "The last 90 days"]);
    await act(async () => { select.value = "30"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    // The comparison is always the last 30 days: choosing a span does not read it again.
    expect(api.asked).toEqual(["/v1/admin/ai-cost?days=7", "/v1/admin/ai-cost/expected", "/v1/admin/ai-cost?days=30"]);
    expect(text("[data-ai-cost-figure=total]")).toContain("$7.65");
    expect(text("[data-ai-cost-span]")).toBe("From 4 Nov 2026 to 3 Dec 2026");
  });

  it("keeps the last answer and says so when a later read could not be finished; a later refusal takes the tab away", async () => {
    const choose30 = async () => {
      const select = host.querySelector<HTMLSelectElement>("#ai-cost-days")!;
      await act(async () => { select.value = "30"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    };
    await mount(server({ later: 503 }));
    expect(text("[data-ai-cost-span-said]")).toBe("");
    await choose30();
    expect(text("[data-ai-cost-span-said]")).toBe("The last 30 days could not be read. What you see below is the earlier answer. Try again.");
    // The 7-day answer is still there.
    expect(text("[data-ai-cost-span]")).toBe("From 27 Nov 2026 to 3 Dec 2026");
    expect(text("[data-ai-cost-figure=total]")).toContain("$1.23");
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount(server({ later: 403 }));
    await choose30();
    expect(host.innerHTML).toBe("");
  });

  it("a dearest debate's Show loads that debate into the first group", async () => {
    const api = server();
    await mount(api);
    await act(async () => host.querySelector<HTMLButtonElement>(`[data-ai-cost-open="${DEBATE}"]`)!.click());
    expect(api.asked).toContain(`/v1/admin/ai-cost/debate/${DEBATE}`);
    expect(host.querySelector<HTMLInputElement>("#ai-cost-ref")!.value).toBe(DEBATE);
    expect(host.querySelector(`#sf-cost-debate [data-ai-cost-shown="${DEBATE}"]`)).not.toBeNull();
  });

  it("what the debates were expected to take beside what they took: one summary line, then each debate with taken over expected", async () => {
    const api = server();
    await mount(api);
    expect(host.textContent).toContain("Expected and taken");
    expect(text("[data-ai-cost-expected-summary]"))
      .toBe("Last 30 days: 2 asked, 1 finished. Taken ÷ expected, median: 1.10. Above the high figure: 0. First estimates: 0.");
    expect(cells("[data-ai-cost-expected-rows]")).toEqual([
      ["2 Dec 2026", "c1000000", "about $0.0330, up to $0.0413", "$0.0363", "1.10×", "Finished", "Show"],
      // Still running: its use so far is no ratio, so a dash (the summary's median counts the finished alone).
      ["1 Dec 2026", "c3000000 · Dig", "$0.0165 to $0.0396, first estimate", "$0.0110", "—", "Running", "Show"]
    ]);
    // A row's Show takes that debate apart in the first group.
    await act(async () => host.querySelector<HTMLButtonElement>(`[data-ai-cost-expected-open="${DEBATE}"]`)!.click());
    expect(api.asked).toContain(`/v1/admin/ai-cost/debate/${DEBATE}`);
    expect(host.querySelector(`#sf-cost-debate [data-ai-cost-shown="${DEBATE}"]`)).not.toBeNull();
  });

  it("no finished debate yet: the summary says so; a comparison that could not be read says so and the rest of the tab stays", async () => {
    await mount(server({ expected: "none-finished" }));
    expect(text("[data-ai-cost-expected-summary]")).toBe("Last 30 days: 2 asked, none finished yet.");
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount(server({ expected: "fails" }));
    expect(text("[data-ai-cost-expected-said]")).toBe("What the debates were expected to take could not be read. Try again later.");
    expect(host.querySelector("[data-ai-cost-expected-rows]")).toBeNull();
    expect(text("[data-ai-cost-figure=total]")).toContain("$1.23");
  });

  it("keeps the digits of small amounts: a charge of 37 millionths of a dollar is not $0.00", async () => {
    await mount(server());
    await paste(DEBATE);
    expect(cells("[data-ai-cost-steps]")[1]).toEqual(["PATH_CHECK:TINY", "$0.000037", "1", "0%"]);
  });
});

describe("the AI cost words", () => {
  it("writes two decimals from a dollar up, four under a dollar and six under a hundredth of a cent", () => {
    expect(formatCost("en", 0)).toBe("$0.00");
    expect(formatCost("en", 12_345_678)).toBe("$12.35");
    expect(formatCost("en", 1_000_000)).toBe("$1.00");
    expect(formatCost("en", 999_999)).toBe("$1.0000");
    expect(formatCost("en", 12_345)).toBe("$0.0123");
    expect(formatCost("en", 100)).toBe("$0.0001");
    expect(formatCost("en", 99)).toBe("$0.000099");
    expect(formatCost("en", 1)).toBe("$0.000001");
  });

  it("finds the first id in a pasted link and names the plan", () => {
    expect(firstId(`https://example.test/public/debate/${PUBLIC.toUpperCase()}?tab=x ${DEBATE}`)).toBe(PUBLIC);
    expect(firstId("no id here")).toBeNull();
    expect(planWords("free", english)).toBe("Free");
    expect(planWords("premium", english)).toBe("Paid");
    expect(planWords("classroom", english)).toBe("classroom");
    expect(planWords(null, english)).toBeNull();
  });
});
