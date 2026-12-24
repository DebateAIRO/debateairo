/**
 * The reason of a debate or a dig its person took back while it waited for its turn (lib/v4/cancelWaiting.ts): their own act, no failure.
 * On its own, with nothing beside it: the bar at the foot of every page asks it, and a page loads all a file it imports needs.
 */
const TAKEN_BACK = "RUN_SETUP_FAILED:CANCELLED_BY_PERSON";

export function takenBack(reason: string | null | undefined): boolean {
  return reason?.trim() === TAKEN_BACK;
}
