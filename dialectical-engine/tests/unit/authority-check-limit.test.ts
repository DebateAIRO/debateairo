import type { Pool, PoolClient } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authorityCheckLimit, setAuthorityCheckLimitForTests } from "../../packages/db/src/authority-check-limit.js";
import { guardedAuthorityQuery } from "../../packages/db/src/staff-access.js";
import { TEST_AUTHORITY_CHECK_LIMIT_MS, withLiveAuthorityCheckLimit } from "../support/authority-check-limit.js";

/**
 * An authority check is refused when it is not answered in time: 750 ms on the live site, with PostgreSQL's own
 * statement limit at 700 ms inside it. Tests run under a longer limit (tests/support/authority-check-limit.ts). This file
 * pins both, so the live figure cannot be raised by accident, and checks that a test can put the live figure back.
 */

type Guard = typeof guardedAuthorityQuery;

/** A pool that never hands out a connection: the check can only end at its limit. */
const stalledPool = { connect: () => new Promise<PoolClient>(() => {}) } as unknown as Pool;

/** A pool whose one connection answers at once and records what it was asked. */
function answeringPool(): { pool: Pool; statements: string[] } {
  const statements: string[] = [];
  const client = { query: async (sql: string) => { statements.push(sql); return { rows: [{ value: 1 }] }; }, release: () => {} };
  return { pool: { connect: async () => client } as unknown as Pool, statements };
}

/** How long the check waits before it is refused, read on fake timers to the millisecond. */
async function refusedAfter(guard: Guard): Promise<number> {
  vi.useFakeTimers();
  const started = Date.now();
  let refusal: unknown;
  const check = guard(stalledPool, "SELECT 1", []).then(() => "answered", (error: unknown) => { refusal = error; return "refused"; });
  let outcome: string | undefined;
  void check.then((value) => { outcome = value; });
  while (outcome === undefined && Date.now() - started < 60_000) await vi.advanceTimersByTimeAsync(1);
  expect(outcome).toBe("refused");
  expect(refusal).toEqual(new Error("AUTHORITY_CHECK_UNAVAILABLE"));
  return Date.now() - started;
}

/** The statement limit the check sets inside its transaction. */
async function statementLimit(guard: Guard): Promise<string | undefined> {
  const { pool, statements } = answeringPool();
  await guard(pool, "SELECT 1", []);
  return statements.find((sql) => sql.startsWith("SET LOCAL statement_timeout"));
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the authority check's limit", () => {
  it("is 750 ms, with a 700 ms statement limit, when nothing has set it", async () => {
    vi.resetModules();
    const fresh = await import("../../packages/db/src/staff-access.js");
    const limit = await import("../../packages/db/src/authority-check-limit.js");
    expect(limit.authorityCheckLimit()).toEqual({ wallMs: 750, statementMs: 700 });
    expect(await refusedAfter(fresh.guardedAuthorityQuery)).toBe(750);
    expect(await statementLimit(fresh.guardedAuthorityQuery)).toBe("SET LOCAL statement_timeout='700ms'");
  });

  it("is the test figure in tests, and the live figure again inside withLiveAuthorityCheckLimit", async () => {
    expect(TEST_AUTHORITY_CHECK_LIMIT_MS).toBe(5_000);
    expect(authorityCheckLimit()).toEqual({ wallMs: TEST_AUTHORITY_CHECK_LIMIT_MS, statementMs: TEST_AUTHORITY_CHECK_LIMIT_MS - 50 });
    expect(await refusedAfter(guardedAuthorityQuery)).toBe(TEST_AUTHORITY_CHECK_LIMIT_MS);
    expect(await statementLimit(guardedAuthorityQuery)).toBe("SET LOCAL statement_timeout='4950ms'");
    await withLiveAuthorityCheckLimit(async () => {
      expect(await refusedAfter(guardedAuthorityQuery)).toBe(750);
      expect(await statementLimit(guardedAuthorityQuery)).toBe("SET LOCAL statement_timeout='700ms'");
    });
    expect(authorityCheckLimit().wallMs).toBe(TEST_AUTHORITY_CHECK_LIMIT_MS);
  });

  it("puts the test figure back when the work inside withLiveAuthorityCheckLimit fails", async () => {
    await expect(withLiveAuthorityCheckLimit(async () => { throw new Error("FIXTURE_FAILURE"); })).rejects.toThrow("FIXTURE_FAILURE");
    expect(authorityCheckLimit().wallMs).toBe(TEST_AUTHORITY_CHECK_LIMIT_MS);
  });

  it("refuses a limit that leaves no room for the statement limit inside it", () => {
    for (const bad of [0, 50, 50.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => setAuthorityCheckLimitForTests(bad)).toThrow("AUTHORITY_CHECK_LIMIT_INVALID");
    }
    expect(authorityCheckLimit().wallMs).toBe(TEST_AUTHORITY_CHECK_LIMIT_MS);
  });
});
