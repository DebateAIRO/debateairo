import { ContractHttpError } from "@debateai/contract";

/**
 * Whether a refusal says the person's sign-in ended: the API's 401, its 409 for a request with no session cookie, or a security code it
 * refused that this browser has no newer one for (the contract client says so, `RENEWED_REQUESTS`). A wrong password is a 401 with a code
 * of its own, and is not this. The API gives each of these in the check that runs before the route's own work, so nothing was done.
 */
export function signInHasEnded(failure: unknown): boolean {
  if (!(failure instanceof ContractHttpError)) return false;
  if (failure.serverCode === "COOKIE_SESSION_REQUIRED") return true;
  if (failure.status === 401) return failure.serverCode === null || failure.serverCode === "SESSION_REQUIRED";
  return failure.status === 403 && failure.code === "SESSION_REQUIRED";
}

/** How long a security confirmation is good for (the session policy's own five minutes), less what its answer took to arrive. */
const CONFIRMATION_GOOD_MS = 5 * 60_000 - 10_000;

/** Whether a confirmation received at `receivedAtMs` has run out, by how long ago that was: no server time is compared with the browser's. */
export function confirmationRanOut(receivedAtMs: number, nowMs: number = Date.now()): boolean {
  return nowMs - receivedAtMs >= CONFIRMATION_GOOD_MS;
}
