import { setAuthorityCheckLimitForTests } from "../../packages/db/src/authority-check-limit.js";

/**
 * The limit an authority check runs under in tests; the root vitest.config.ts runs this file before every test file.
 * The live limit is 750 ms from asking for a connection to the answer (packages/db/src/authority-check-limit.ts). On CI
 * thirty test files share one machine, each with its own PostgreSQL, and a check there has passed 750 ms by chance: a
 * staff request was then refused (403) or the session counted as gone (401). Five seconds is more than six times the
 * live limit and still far below vitest's 120 s per test; a test that waits for a refusal on purpose does not pay it,
 * because it runs that part under the live limit (withLiveAuthorityCheckLimit below).
 */
export const TEST_AUTHORITY_CHECK_LIMIT_MS = 5_000;

setAuthorityCheckLimitForTests(TEST_AUTHORITY_CHECK_LIMIT_MS);

/**
 * Runs `work` with checks under the live limit, then puts the test limit back. For a test that holds a row or a table
 * on purpose and expects the check to be refused, or expects PostgreSQL to end the held statement: the test then proves
 * the live figure and does not wait out the longer one. A check reads its limit when it starts, so the checks started
 * inside `work` are the ones that run under it. A test that needs this shows "canceling statement due to statement
 * timeout" for a guarded read in its database log when it runs under the live limit.
 */
export async function withLiveAuthorityCheckLimit<T>(work: () => Promise<T>): Promise<T> {
  const before = setAuthorityCheckLimitForTests(undefined);
  try {
    return await work();
  } finally {
    setAuthorityCheckLimitForTests(before);
  }
}
