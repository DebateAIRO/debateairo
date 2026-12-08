// tests/unit/ai-problems-routes.test.ts
// The AI problems over HTTP, on fake ports: a current staff session first, and the database's door decides whether it is the Owner
// or a member who may read AI work (0235), so a refusal there reads nothing; the span is today, the last 7 or the last 30 days (7 when
// none is named), any other span answers 422; `reading` is the server's IMPROVE_READING_OFFERED; an absent service answers 404, a
// database answer that does not fit the contract 503, and a read the database stopped at its time limit 503. Data is made up.
import { describe, expect, it } from "vitest";
import type { AiProblemsSpanAnswer } from "@debateai/budget";
import { AiProblemsHttpError, registerAiProblemRoutes } from "../../apps/api/src/staff/ai-problems.js";

const ROOT = "e1000000-0000-4000-8000-000000000001";
const SPAN: AiProblemsSpanAnswer = {
  from: "2026-12-01", to: "2026-12-07", sends: 7, problems: 1,
  calls: [{ site: "STORY:CHECKER:1", model: "preview:glm-test", sends: 7 }],
  lines: [{ site: "STORY:CHECKER:1", model: "preview:glm-test", kind: "CUT_OFF", times: 1, asked_again: 0, repaired: 0, backup: 1, not_answered: 0,
    unknown: 0, backup_sends: 0, charge_micros: 55, levels: ["high"], limit_max: 8192, peak: { thinking_tokens: 8192, limit: 8192 }, issues: [], unrecorded: 0 }],
  latest: [{ at: "2026-12-07T21:00:00+00:00", run_id: ROOT, root_run_id: ROOT, started_at: null, plan_tier: null, publication_ref: null,
    site: "STORY:CHECKER:1", model: "preview:glm-test", level: "high", kind: "CUT_OFF", backup: false, issues: null, input_tokens: 15_500,
    output_tokens: 8192, thinking_tokens: 8192, limit: 8192, charge_micros: 55, ended: "BACKUP", reply_ref: null }],
  tasks: { reports: { count: 0, newest: [] }, stories: { count: 0, newest: [] }, debates: { count: 0, newest: [] } }
};

function world(input: Readonly<{ designation?: string; current?: boolean; absent?: boolean; span?: unknown; fails?: unknown; reading?: boolean }> = {}) {
  const handlers = new Map<string, (request: unknown, reply: unknown) => Promise<unknown>>();
  const reads: unknown[][] = [];
  const headers: Record<string, string> = {};
  const authentication = { context: { userId: "u", staffId: "s", designation: input.designation ?? "OWNER" }, baseSession: { tokenHash: "t" } };
  registerAiProblemRoutes((method, path, handler) => { handlers.set(`${method} ${path}`, handler as never); },
    () => input.absent === true ? undefined : ({ readingOffered: input.reading ?? false, repository: {
      readSpan: async (...args: unknown[]) => { reads.push(args); if ("fails" in input) throw input.fails; return "span" in input ? input.span : SPAN; }
    } }),
    () => ({ assertCurrent: async () => { if (input.current === false) throw new Error("STAFF_AUTHORITY_INVALID"); } }) as never,
    () => authentication as never);
  const reply = { header: (name: string, value: string) => { headers[name] = value; return reply; } };
  const call = (request: object = {}) => handlers.get("GET /v1/admin/ai-problems")!({ params: {}, query: {}, ...request }, reply);
  return { call, reads, headers };
}

describe("the AI problems", () => {
  it("reads the last 7 days by default, never cached, and names each step in plain words", async () => {
    const here = world();
    const page = await here.call() as { days: number; reading: boolean; lines: Array<{ step: string; words: string; sends: number }> };
    expect(page.days).toBe(7);
    expect(page.reading).toBe(false);
    expect(page.lines).toEqual([expect.objectContaining({ step: "STORY:CHECKER", words: "checking the story", sends: 7 })]);
    expect(here.reads).toEqual([[expect.objectContaining({ designation: "OWNER" }), "t", 7]]);
    expect(here.headers["Cache-Control"]).toBe("no-store");
    for (const days of ["1", "30"]) await here.call({ query: { days } });
    expect(here.reads.map((read) => read[2])).toEqual([7, 1, 30]);
  });

  it("answers 422 for any other span or question, before anything is read", async () => {
    for (const query of [{ days: "0" }, { days: "14" }, { days: "31" }, { days: "90" }, { days: "x" }, { days: "7", limit: "5" }]) {
      const here = world();
      await expect(here.call({ query }), JSON.stringify(query)).rejects.toMatchObject({ status: 422, code: "STAFF_INPUT_INVALID" });
      expect(here.reads).toEqual([]);
    }
  });

  it("a staff session that is not current is refused before anything is read; a member is asked of the database, which decides", async () => {
    const stale = world({ current: false });
    await expect(stale.call()).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    // A bad span does not tell a refused caller anything more.
    await expect(stale.call({ query: { days: "14" } })).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect(stale.reads).toEqual([]);
    const member = world({ designation: "MEMBER" });
    await member.call();
    expect(member.reads).toEqual([[expect.objectContaining({ designation: "MEMBER" }), "t", 7]]);
    const refused = Object.assign(new Error("STAFF_AUTHORITY_INVALID"), { code: "P0001" });
    await expect(world({ designation: "MEMBER", fails: refused }).call()).rejects.toBe(refused);
  });

  it("says whether a row's stored reply may be opened here: the server's setting", async () => {
    expect(await world({ reading: true }).call()).toMatchObject({ reading: true });
  });

  it("an absent service answers 404; a database answer that does not fit the contract answers 503, never half a page", async () => {
    await expect(world({ absent: true }).call()).rejects.toEqual(new AiProblemsHttpError(404, "NOT_FOUND"));
    const unavailable = new AiProblemsHttpError(503, "STAFF_UNAVAILABLE");
    await expect(world({ span: null }).call()).rejects.toEqual(unavailable);
    await expect(world({ span: { ...SPAN, from: "yesterday" } }).call()).rejects.toEqual(unavailable);
    await expect(world({ span: { ...SPAN, sends: -1 } }).call()).rejects.toEqual(unavailable);
    await expect(world({ span: { ...SPAN, latest: [{ ...SPAN.latest[0], kind: "LOST" }] } }).call()).rejects.toEqual(unavailable);
    await expect(world({ span: { ...SPAN, latest: [{ ...SPAN.latest[0], run_id: "not-an-id" }] } }).call()).rejects.toEqual(unavailable);
  });

  it("a read the database stopped at its time limit answers 503; any other failure is left to the staff routes", async () => {
    const stopped = Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" });
    await expect(world({ fails: stopped }).call()).rejects.toEqual(new AiProblemsHttpError(503, "STAFF_UNAVAILABLE"));
    const other = Object.assign(new Error("refused"), { code: "42501" });
    await expect(world({ fails: other }).call()).rejects.toBe(other);
  });
});
