import { afterEach, beforeEach } from "vitest";
import { FORWARD_STEPS } from "./forward-chain-steps.js";

/**
 * Milliseconds allowed for one step's re-check of one earlier step. The slowest test measured on a busy machine, which also replays the finished
 * chain four times, took 6.5 for each; most took 2 to 4. So this is a little over twice the slowest.
 */
const RECHECK_ALLOWANCE_MS = 15;

/**
 * The time limit, in milliseconds, of a test that takes `databases` new databases through every migration.
 *
 * Each step after 0110 re-checks every step before it when it is applied (applyForwardStep), so one database costs about
 * the square of the number of steps, and nearly all of such a test's time goes there. A fixed number that fits today is
 * too short some steps later, on the machines that run several test files at once first. This limit follows the list of
 * steps, so a new step brings its own time with it. Replaying the finished chain is cheap and needs no database counted.
 *
 * It is long: about 7 minutes at 167 steps, 10 at 200 and 22 at 300. A build that hangs would take all of it in every test of
 * a file, and the workflow stops the whole job at 75 minutes without naming a test. So a file that uses this limit also
 * calls `stopAfterATimeout`.
 */
export function wholeChainLimit(databases = 1): number {
  return databases * FORWARD_STEPS.length ** 2 * RECHECK_ALLOWANCE_MS;
}

/** Called once at the top of a test file: after one test has run out of time, each later test of the file fails at once and names it. */
export function stopAfterATimeout(): void {
  let timedOut: string | null = null;
  beforeEach(() => {
    if (timedOut !== null) throw new Error(`NOT_RUN: "${timedOut}" ran out of time before this test`);
  });
  afterEach(({ task }) => {
    if (task.result?.errors?.some((error) => /^Test timed out in /u.test(error.message)) === true) timedOut ??= task.name;
  });
}
