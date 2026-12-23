import { FORWARD_STEPS } from "./forward-chain-steps.js";

/** Milliseconds allowed for one step's re-check of one earlier step: about three times what a busy machine takes. */
const RECHECK_ALLOWANCE_MS = 9;

/**
 * The time limit, in milliseconds, of a test that takes `databases` new databases through every migration.
 *
 * Each step after 0110 re-checks every step before it when it is applied (applyForwardStep), so one database costs about
 * the square of the number of steps, and nearly all of such a test's time goes there. A fixed number that fits today is
 * too short some steps later, on the machines that run several test files at once first. This limit follows the list of
 * steps, so a new step brings its own time with it. Replaying the finished chain is cheap and needs no database counted.
 */
export function wholeChainLimit(databases = 1): number {
  return databases * FORWARD_STEPS.length ** 2 * RECHECK_ALLOWANCE_MS;
}
