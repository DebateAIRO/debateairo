// tests/unit/ai-calls-routes.test.ts
// Every AI call of one debate over HTTP (migration 0236), on fake ports: a current staff session first, then the database's door
// decides whether it is the Owner or a member who may read AI work, so a refusal there reads nothing; the debate's id in the path, the
// page's start and "only problems" in the question, anything else 422; never cached; `reading` is the server's
// IMPROVE_READING_OFFERED; the Owner's page carries each charge and a reader's has every charge null; an id that names no debate,
// and an absent service, answer 404; a page's start the database refuses answers 422; an answer that does not fit the contract, or
// a read stopped at its time limit, answers 503. Data is made up.
import { describe, expect, it } from "vitest";
import { AiProblemsHttpError, registerAiProblemRoutes } from "../../apps/api/src/staff/ai-problems.js";

const ROOT = "e1000000-0000-4000-8000-000000000001";
const DIG = "e1000000-0000-4000-8000-000000000002";
const REPLY = "e2000000-0000-4000-8000-000000000001";
const call = (overrides: Record<string, unknown> = {}) => ({
  sequence: 11, run_id: ROOT, started_at: "2026-12-07T21:00:00+00:00", finished_at: "2026-12-07T21:00:44+00:00", site: "STORY:CHECKER:1:BACKUP",
  model: "preview:qwen-test", level: "none", outcome: "OK", kind: "BACKUP_ASKED", second_send: false, backup: true, repair: false,
  input_tokens: 1_100, output_tokens: 220, thinking_tokens: 0, cached_tokens: 880, cache_write_tokens: 220, limit: 8192, reply_ref: REPLY, charge_micros: 44,
  ...overrides
});
const PAGE = {
  root_run_id: ROOT, runs: [{ run_id: ROOT, parent_run_id: null, started_at: "2026-12-07T20:00:00+00:00", public_dig: false },
    { run_id: DIG, parent_run_id: ROOT, started_at: "2026-12-07T20:30:00+00:00", public_dig: true }],
  calls: 2, problems: 1, only_problems: false,
  rows: [call(), call({ sequence: 22, run_id: DIG, site: "PATH_REWRITE:WRITER:3", outcome: "FAILED", kind: "CUT_OFF", backup: false, second_send: true,
    reply_ref: null, input_tokens: null, output_tokens: null, thinking_tokens: null, cached_tokens: null, cache_write_tokens: null, limit: null,
    charge_micros: null })],
  next: null
};
/** The Owner's answer carries each call's charge (`money` true); a reader's has none at all (`money` false). */
const OWNER_PAGE = { ...PAGE, money: true };
const READER_PAGE = { ...PAGE, money: false, rows: PAGE.rows.map(({ charge_micros: _left, ...row }) => row) };

function world(input: Readonly<{ current?: boolean; absent?: boolean; page?: unknown; fails?: unknown; reading?: boolean; designation?: string }> = {}) {
  const handlers = new Map<string, (request: unknown, reply: unknown) => Promise<unknown>>();
  const reads: unknown[][] = [];
  const headers: Record<string, string> = {};
  const authentication = { context: { userId: "u", staffId: "s", designation: input.designation ?? "OWNER" }, baseSession: { tokenHash: "t" } };
  registerAiProblemRoutes((method, path, handler) => { handlers.set(`${method} ${path}`, handler as never); },
    () => input.absent === true ? undefined : ({ readingOffered: input.reading ?? false, repository: {
      readSpan: async () => { throw new Error("NOT_THIS_ROUTE"); },
      readDebateCalls: async (...args: unknown[]) => { reads.push(args); if ("fails" in input) throw input.fails; return "page" in input ? input.page : OWNER_PAGE; }
    } }),
    () => ({ assertCurrent: async () => { if (input.current === false) throw new Error("STAFF_AUTHORITY_INVALID"); } }) as never,
    () => authentication as never);
  const reply = { header: (name: string, value: string) => { headers[name] = value; return reply; } };
  const read = (request: object = {}) => handlers.get("GET /v1/admin/ai-calls/:ref")!({ params: { ref: DIG }, query: {}, ...request }, reply);
  return { read, reads, headers };
}

describe("every AI call of one debate", () => {
  it("reads the first page of every call by the id it is given, never cached, each step by its short name and its words", async () => {
    const here = world();
    const page = await here.read() as { root_run_id: string; reading: boolean; money: boolean; rows: Array<{ step: string; name: string | null; words: string | null;
      charge_micros: number | null; cached_tokens: number | null; cache_write_tokens: number | null }> };
    expect(here.reads).toEqual([[expect.objectContaining({ designation: "OWNER" }), "t", DIG, null, false, false]]);
    expect(here.headers["Cache-Control"]).toBe("no-store");
    expect(page).toMatchObject({ root_run_id: ROOT, reading: false, money: true, calls: 2, problems: 1, next: null });
    expect(page.rows[0]).toMatchObject({ step: "STORY:CHECKER", name: "Story: check", words: "checking the story", charge_micros: 44 });
    expect(page.rows[1]).toMatchObject({ step: "PATH_REWRITE:WRITER", name: "Dig: path rewrite", kind: "CUT_OFF", second_send: true });
    // What each call read from the vendor's prompt cache and what it wrote to it; nothing on record for a call with no reply.
    expect(page.rows.map((row) => [row.cached_tokens, row.cache_write_tokens])).toEqual([[880, 220], [null, null]]);
  });

  it("a reader's page carries the cache writes too; a database answer without them (0236's door) reads as not reported", async () => {
    const readers = await world({ designation: "MEMBER", page: READER_PAGE }).read() as { rows: Array<{ cache_write_tokens: number | null }> };
    expect(readers.rows.map((row) => row.cache_write_tokens)).toEqual([220, null]);
    const older = { ...OWNER_PAGE, rows: OWNER_PAGE.rows.map(({ cache_write_tokens: _none, ...row }) => row) };
    const page = await world({ page: older }).read() as { rows: Array<{ cache_write_tokens: number | null }> };
    expect(page.rows.map((row) => row.cache_write_tokens)).toEqual([null, null]);
    await expect(world({ page: { ...OWNER_PAGE, rows: [call({ cache_write_tokens: -1 })] } }).read()).rejects.toEqual(new AiProblemsHttpError(503, "STAFF_UNAVAILABLE"));
  });

  it("hands the page's start and \"only problems\" to the database, and answers 422 for anything else before anything is read", async () => {
    const here = world();
    await here.read({ query: { after: "4096", only: "problems" } });
    expect(here.reads[0]!.slice(3)).toEqual([4096, true, false]);
    for (const request of [{ params: { ref: "not-an-id" } }, { query: { after: "0" } }, { query: { after: "-5" } }, { query: { after: "x" } },
      { query: { after: "12345678901234567" } }, { query: { only: "healthy" } }, { query: { limit: "10" } }]) {
      const refused = world();
      await expect(refused.read(request), JSON.stringify(request)).rejects.toMatchObject({ status: 422, code: "STAFF_INPUT_INVALID" });
      expect(refused.reads).toEqual([]);
    }
  });

  it("a staff session that is not current is refused before anything is read; a member is asked of the database, which decides", async () => {
    const stale = world({ current: false });
    await expect(stale.read()).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    // A bad id does not tell a refused caller anything more.
    await expect(stale.read({ params: { ref: "not-an-id" } })).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect(stale.reads).toEqual([]);
    const refusal = Object.assign(new Error("STAFF_AUTHORITY_INVALID"), { code: "P0001" });
    await expect(world({ designation: "MEMBER", fails: refusal }).read()).rejects.toBe(refusal);
  });

  it("says whether a row's stored reply may be opened here: the server's setting, which the database is handed too", async () => {
    const here = world({ reading: true });
    expect(await here.read()).toMatchObject({ reading: true });
    expect(here.reads[0]![5]).toBe(true);
  });

  it("the Owner's page carries the charges; a reader's, which the database sent with none, has every charge null", async () => {
    const readers = await world({ designation: "MEMBER", page: READER_PAGE }).read() as { money: boolean; rows: Array<{ charge_micros: number | null }> };
    expect(readers.money).toBe(false);
    expect(readers.rows.map((row) => row.charge_micros)).toEqual([null, null]);
    // An answer that says no money but carries a charge, or says nothing of money, is the server's fault and is not shown.
    const unavailable = new AiProblemsHttpError(503, "STAFF_UNAVAILABLE");
    await expect(world({ page: { ...READER_PAGE, rows: PAGE.rows } }).read()).rejects.toEqual(unavailable);
    await expect(world({ page: PAGE }).read()).rejects.toEqual(unavailable);
  });

  it("an id that names no debate and an absent service answer 404; a page's start the database refuses answers 422", async () => {
    await expect(world({ page: null }).read()).rejects.toEqual(new AiProblemsHttpError(404, "NOT_FOUND"));
    await expect(world({ absent: true }).read()).rejects.toEqual(new AiProblemsHttpError(404, "NOT_FOUND"));
    const cursor = Object.assign(new Error("DEBATE_AI_CALLS_INPUT_INVALID"), { code: "22023" });
    await expect(world({ fails: cursor }).read({ query: { after: "77" } })).rejects.toEqual(new AiProblemsHttpError(422, "STAFF_INPUT_INVALID"));
    // Another refusal of the same class stays the staff routes' own to name.
    const other = Object.assign(new Error("SOMETHING_ELSE"), { code: "22023" });
    await expect(world({ fails: other }).read()).rejects.toBe(other);
  });

  it("an answer that does not fit the contract answers 503, never half a page; so does a read stopped at its time limit", async () => {
    const unavailable = new AiProblemsHttpError(503, "STAFF_UNAVAILABLE");
    await expect(world({ page: { ...OWNER_PAGE, rows: [call({ outcome: "LOST" })] } }).read()).rejects.toEqual(unavailable);
    await expect(world({ page: { ...OWNER_PAGE, rows: [call({ kind: "LOST" })] } }).read()).rejects.toEqual(unavailable);
    await expect(world({ page: { ...OWNER_PAGE, rows: [call({ run_id: "not-an-id" })] } }).read()).rejects.toEqual(unavailable);
    await expect(world({ page: { ...OWNER_PAGE, rows: [call({ input_tokens: -1 })] } }).read()).rejects.toEqual(unavailable);
    await expect(world({ page: { ...OWNER_PAGE, rows: Array.from({ length: 501 }, (_, at) => call({ sequence: at + 1 })) } }).read()).rejects.toEqual(unavailable);
    await expect(world({ page: { ...OWNER_PAGE, next: 0 } }).read()).rejects.toEqual(unavailable);
    const stopped = Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" });
    await expect(world({ fails: stopped }).read()).rejects.toEqual(unavailable);
    const other = Object.assign(new Error("refused"), { code: "42501" });
    await expect(world({ fails: other }).read()).rejects.toBe(other);
  });
});
