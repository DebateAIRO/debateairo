/** How long one authority check may take on the live site: from asking the pool for a connection to the answer.
 * A check that is not answered in time is refused, never waited for. */
const LIVE_LIMIT_MS = 750;
/** The statement limit inside a check stays this much below its wall-clock limit, so PostgreSQL stops a blocked
 * statement itself (700 ms on the live site) before the connection is cut (750 ms). */
const STATEMENT_MARGIN_MS = 50;
let limitMs = LIVE_LIMIT_MS;
export type AuthorityCheckLimit = Readonly<{ wallMs: number; statementMs: number }>;
/** The limits a check starting now runs under; a check reads them once, when it starts. */
export function authorityCheckLimit(): AuthorityCheckLimit {
    return Object.freeze({ wallMs: limitMs, statementMs: limitMs - STATEMENT_MARGIN_MS });
}
/** For tests only: no file under apps/, packages/, deploy/ or tools/ calls it, and @debateai/db does not export it
 * (tests/architecture/authority-check-limit-tests-only.test.ts). Many database tests side by side on one CI machine
 * can be slow enough to pass the live limit by chance, so the test setup gives checks a longer limit; a test that
 * proves a refusal puts the live limit back for that part. `undefined` means the live limit. Returns the wall-clock
 * limit that was in force before, so a caller can put it back. */
export function setAuthorityCheckLimitForTests(ms: number | undefined): number {
    if (ms !== undefined && (!Number.isSafeInteger(ms) || ms <= STATEMENT_MARGIN_MS))
        throw new RangeError('AUTHORITY_CHECK_LIMIT_INVALID');
    const before = limitMs;
    limitMs = ms ?? LIVE_LIMIT_MS;
    return before;
}
