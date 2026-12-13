// tests/unit/ai-cost-routes.test.ts
// The Owner's AI cost over HTTP, on fake ports: only the Owner reads, and nothing is read before that is known; the span
// asks the last 7 days by default and the 50 dearest debates; an id that names no debate answers 404, an absent service 404,
// and a database answer that does not fit the contract 503. The expected figures' comparison (0243) is the last 30 days, the Owner's alone.
// Data is made up.
import { describe, expect, it, vi } from "vitest";
import { setTeamAlarmSink } from "@debateai/kernel";
import type { AiCostDebateAnswer, AiCostSpanAnswer } from "@debateai/budget";
import { AI_COST_SITE_PAID_REFUSED, AiCostHttpError, registerAiCostRoutes } from "../../apps/api/src/staff/ai-cost.js";

const ROOT = "b1000000-0000-4000-8000-000000000001";
const SPAN: AiCostSpanAnswer = {
  from: "2026-11-27", to: "2026-12-03", total: { charge_micros: 12, charges: 2, site_paid_micros: 5, site_paid_charges: 1 }, debate_count: 1, median_micros: 12, ninetieth_micros: 12,
  dearest: [{ root_run_id: ROOT, started_at: null, plan_tier: null, publication_ref: null, digs: 0, charge_micros: 12, charges: 2,
    list_micros: 15, listed_charge_micros: 12, listed_charges: 2, site_paid_micros: 5, site_paid_charges: 1 }],
  outside: [], vendors: [{ month: "2026-12", provider_ref: "preview:qwen-3-8-flash", charge_micros: 12, charges: 2 }]
};
const DEBATE: AiCostDebateAnswer = {
  root_run_id: ROOT, started_at: null, plan_tier: null, publication_ref: null,
  runs: [{ run_id: ROOT, parent_run_id: null, started_at: null, public_dig: false }],
  groups: [{ run_id: ROOT, spend_source: "RUN", model_role: null, call_site_key: "PANEL:JUDGE:critic:0", provider_ref: "preview:qwen-3-8-flash",
    maker: "Alibaba", model_id: "Qwen/Qwen3.8-Flash", charges: 2, charge_micros: 12, input_tokens: 20, output_tokens: 4, cached_input_tokens: 0,
    cached_reported_charges: 0, list_micros: 15, listed_charge_micros: 12, listed_charges: 2, fallback_charges: 0 }],
  site_paid: { charge_micros: 5, charges: 1 }
};

const EXPECTED = {
  from: "2026-11-10", to: "2026-12-09", debates: 2,
  rows: [
    { run_id: ROOT, recorded_at: "2026-12-09T10:00:00.000+00:00", dig: false, basis: "MEASURED", measured_runs: 7, typical_micros: 11_000,
      low_micros: 8_800, high_micros: 13_750, took_micros: 12_100, state: "FINISHED" },
    { run_id: "b2000000-0000-4000-8000-000000000002", recorded_at: "2026-12-08T10:00:00.000+00:00", dig: true, basis: "FIRST", measured_runs: 0,
      typical_micros: 22_000, low_micros: 16_500, high_micros: 39_600, took_micros: 0, state: "RUNNING" }
  ],
  summary: { finished: 1, median_took_over_typical: 1.1, above_high: 0, first: 0 }
};

function world(input: Readonly<{ designation?: string; capable?: boolean; absent?: boolean; span?: unknown; debate?: unknown; expected?: unknown;
  fails?: unknown }> = {}) {
  const handlers = new Map<string, (request: unknown, reply: unknown) => Promise<unknown>>();
  const reads: unknown[][] = [];
  const headers: Record<string, string> = {};
  const authentication = { context: { userId: "u", staffId: "s", designation: input.designation ?? "OWNER" }, baseSession: { tokenHash: "t" } };
  registerAiCostRoutes((method, path, handler) => { handlers.set(`${method} ${path}`, handler as never); },
    () => input.absent === true ? undefined : ({ repository: {
      readSpan: async (...args: unknown[]) => { reads.push(["span", ...args]); if ("fails" in input) throw input.fails; return "span" in input ? input.span : SPAN; },
      readDebate: async (...args: unknown[]) => { reads.push(["debate", ...args]); if ("fails" in input) throw input.fails; return "debate" in input ? input.debate : DEBATE; },
      readExpectedComparison: async (...args: unknown[]) => {
        reads.push(["expected", ...args]);
        if ("fails" in input) throw input.fails;
        return "expected" in input ? input.expected : EXPECTED;
      }
    } }),
    () => ({ requireCapability: async (_authentication: unknown, capability: string) => {
      if (capability !== "TEAM_GRANT" || input.capable === false) throw new AiCostHttpError(403, "STAFF_REQUEST_REFUSED");
    } }) as never,
    () => authentication as never);
  const reply = { header: (name: string, value: string) => { headers[name] = value; return reply; } };
  const call = (key: string, request: object = {}) => handlers.get(key)!({ params: {}, query: {}, ...request }, reply);
  return { call, reads, headers };
}

describe("the Owner's AI cost", () => {
  it("reads the last 7 days and the 50 dearest debates by default, for the Owner, never cached", async () => {
    const here = world();
    const page = await here.call("GET /v1/admin/ai-cost") as { days: number; vendors: unknown[]; total: unknown;
      debates: { dearest: { site_paid_micros: number; site_paid_charges: number }[] } };
    expect(page.days).toBe(7);
    // 0267: what the site paid, beside the span's total and each debate's.
    expect(page.total).toEqual({ charge_micros: 12, charges: 2, site_paid_micros: 5, site_paid_charges: 1 });
    expect(page.debates.dearest[0]).toMatchObject({ site_paid_micros: 5, site_paid_charges: 1 });
    expect(page.vendors).toEqual([{ month: "2026-12", vendor: "DeepInfra", charge_micros: 12, charges: 2 }]);
    expect(here.reads).toEqual([["span", expect.objectContaining({ designation: "OWNER" }), "t", 7, 50]]);
    expect(here.headers["Cache-Control"]).toBe("no-store");
    await here.call("GET /v1/admin/ai-cost", { query: { days: "30" } });
    expect(here.reads[1]).toEqual(["span", expect.anything(), "t", 30, 50]);
  });

  it("refuses a span outside 1 to 90 days, and any other question", async () => {
    for (const query of [{ days: "0" }, { days: "91" }, { days: "x" }, { days: "7", limit: "5" }]) {
      await expect(world().call("GET /v1/admin/ai-cost", { query })).rejects.toMatchObject({ status: 422, code: "STAFF_INPUT_INVALID" });
    }
  });

  it("only the Owner, and nothing is read for anyone else", async () => {
    for (const refused of [world({ designation: "MEMBER" }), world({ capable: false })]) {
      await expect(refused.call("GET /v1/admin/ai-cost")).rejects.toMatchObject({ status: 403, code: "STAFF_REQUEST_REFUSED" });
      await expect(refused.call("GET /v1/admin/ai-cost/debate/:ref", { params: { ref: ROOT } })).rejects.toMatchObject({ status: 403 });
      expect(refused.reads).toEqual([]);
    }
  });

  it("one debate by its id; an id that names nothing, a bad id and an absent service answer 404 or 422", async () => {
    const here = world();
    const debate = await here.call("GET /v1/admin/ai-cost/debate/:ref", { params: { ref: ROOT } }) as { total: { charge_micros: number }; parts: unknown[];
      site_paid: unknown };
    expect(debate.total.charge_micros).toBe(12);
    expect(debate.site_paid).toEqual({ charge_micros: 5, charges: 1 });
    expect(debate.parts).toHaveLength(1);
    expect(here.reads).toEqual([["debate", expect.anything(), "t", ROOT]]);
    await expect(world({ debate: null }).call("GET /v1/admin/ai-cost/debate/:ref", { params: { ref: ROOT } }))
      .rejects.toEqual(new AiCostHttpError(404, "NOT_FOUND"));
    await expect(world().call("GET /v1/admin/ai-cost/debate/:ref", { params: { ref: "not-an-id" } })).rejects.toMatchObject({ status: 422 });
    await expect(world({ absent: true }).call("GET /v1/admin/ai-cost")).rejects.toEqual(new AiCostHttpError(404, "NOT_FOUND"));
    await expect(world({ absent: true }).call("GET /v1/admin/ai-cost/debate/:ref", { params: { ref: ROOT } })).rejects.toMatchObject({ status: 404 });
  });

  it("a database answer that does not fit the contract answers 503, never half a page", async () => {
    const unavailable = new AiCostHttpError(503, "STAFF_UNAVAILABLE");
    await expect(world({ span: null }).call("GET /v1/admin/ai-cost")).rejects.toEqual(unavailable);
    await expect(world({ span: { ...SPAN, from: "yesterday" } }).call("GET /v1/admin/ai-cost")).rejects.toEqual(unavailable);
    await expect(world({ span: { ...SPAN, total: { charge_micros: -1, charges: 0 } } }).call("GET /v1/admin/ai-cost")).rejects.toEqual(unavailable);
    await expect(world({ debate: { ...DEBATE, root_run_id: "not-an-id" } }).call("GET /v1/admin/ai-cost/debate/:ref", { params: { ref: ROOT } }))
      .rejects.toEqual(unavailable);
    await expect(world({ debate: { ...DEBATE, groups: "none" } }).call("GET /v1/admin/ai-cost/debate/:ref", { params: { ref: ROOT } }))
      .rejects.toEqual(unavailable);
    // 0267: what the site paid, missing, refuses the answer.
    await expect(world({ debate: { ...DEBATE, site_paid: undefined } }).call("GET /v1/admin/ai-cost/debate/:ref", { params: { ref: ROOT } }))
      .rejects.toEqual(unavailable);
  });

  it("a figure of what the site paid above its own total is left out alone: the page is served and the team is told which debate", async () => {
    const alarms: Readonly<Record<string, unknown>>[] = [];
    setTeamAlarmSink((line) => { alarms.push(line); });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const debate = await world({ debate: { ...DEBATE, site_paid: { charge_micros: 13, charges: 1 } } })
        .call("GET /v1/admin/ai-cost/debate/:ref", { params: { ref: ROOT } }) as { site_paid: unknown; total: { charge_micros: number } };
      expect(debate.site_paid).toBeNull();
      expect(debate.total.charge_micros).toBe(12);
      const page = await world({ span: { ...SPAN, dearest: [{ ...SPAN.dearest[0]!, site_paid_micros: 13 }] } }).call("GET /v1/admin/ai-cost") as
        { total: { site_paid_micros: number | null }; debates: { dearest: { site_paid_micros: number | null }[] } };
      expect(page.debates.dearest[0]!.site_paid_micros).toBeNull();
      expect(page.total.site_paid_micros).toBe(5);
      const total = await world({ span: { ...SPAN, total: { ...SPAN.total, site_paid_charges: 3 } } }).call("GET /v1/admin/ai-cost") as
        { total: { site_paid_micros: number | null } };
      expect(total.total.site_paid_micros).toBeNull();
      expect(alarms.map((line) => [line["alarm"], line["debate"]])).toEqual([[AI_COST_SITE_PAID_REFUSED, ROOT], [AI_COST_SITE_PAID_REFUSED, ROOT],
        [AI_COST_SITE_PAID_REFUSED, null]]);
    } finally {
      setTeamAlarmSink(null);
      warn.mockRestore();
    }
  });

  it("what the debates were expected to take: the last 30 days and at most 100 listed, for the Owner alone, never cached", async () => {
    const here = world();
    expect(await here.call("GET /v1/admin/ai-cost/expected")).toEqual(EXPECTED);
    expect(here.reads).toEqual([["expected", expect.objectContaining({ designation: "OWNER" }), "t", 30, 100]]);
    expect(here.headers["Cache-Control"]).toBe("no-store");
    // No question may change the span.
    await expect(here.call("GET /v1/admin/ai-cost/expected", { query: { days: "7" } })).rejects.toMatchObject({ status: 422, code: "STAFF_INPUT_INVALID" });
    for (const refused of [world({ designation: "MEMBER" }), world({ capable: false })]) {
      await expect(refused.call("GET /v1/admin/ai-cost/expected")).rejects.toMatchObject({ status: 403, code: "STAFF_REQUEST_REFUSED" });
      expect(refused.reads).toEqual([]);
    }
    await expect(world({ absent: true }).call("GET /v1/admin/ai-cost/expected")).rejects.toEqual(new AiCostHttpError(404, "NOT_FOUND"));
    // An answer that does not fit the contract is never shown half.
    const unavailable = new AiCostHttpError(503, "STAFF_UNAVAILABLE");
    for (const broken of [null, { ...EXPECTED, rows: [{ ...EXPECTED.rows[0], basis: "GUESS" }] }, { ...EXPECTED, summary: { ...EXPECTED.summary, first: -1 } }]) {
      await expect(world({ expected: broken }).call("GET /v1/admin/ai-cost/expected")).rejects.toEqual(unavailable);
    }
    // None finished: the median is null.
    const none = { ...EXPECTED, rows: [], debates: 0, summary: { finished: 0, median_took_over_typical: null, above_high: 0, first: 0 } };
    expect(await world({ expected: none }).call("GET /v1/admin/ai-cost/expected")).toEqual(none);
  });

  it("a read the database stopped at its time limit answers 503; any other failure is left to the staff routes", async () => {
    const stopped = Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" });
    const unavailable = new AiCostHttpError(503, "STAFF_UNAVAILABLE");
    await expect(world({ fails: stopped }).call("GET /v1/admin/ai-cost")).rejects.toEqual(unavailable);
    await expect(world({ fails: stopped }).call("GET /v1/admin/ai-cost/debate/:ref", { params: { ref: ROOT } })).rejects.toEqual(unavailable);
    await expect(world({ fails: stopped }).call("GET /v1/admin/ai-cost/expected")).rejects.toEqual(unavailable);
    const other = Object.assign(new Error("refused"), { code: "42501" });
    await expect(world({ fails: other }).call("GET /v1/admin/ai-cost")).rejects.toBe(other);
  });
});
