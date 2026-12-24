import type { PreviewGateTrials } from "./preview-gate-state.js";

/**
 * THE NUMBERS EVERY ROAD TO A SPENDING GATE SHARES. A gate counts the calls that never reached its company and closes at `closesAt` with no
 * answered call in between; calls that were under way together count once. Several processes send through one gate, and none sees another's
 * calls that are still out: so none may bring a gate past `leaveAtMost`, and one try more from another road is still not the call that
 * closes it.
 */
export const GATE_COUNT = Object.freeze({
  /** UNSENT_HALT_STREAK in packages/providers/ops/preview_budget_authority.py. */
  closesAt: 5,
  /** The most one road may leave a gate counting, were everything it has out lost: the last try before four is a person's press's. */
  leaveAtMost: 3,
  /** From this count on the runner's checks are not sent: what is left belongs to a person's press. */
  checksStopAt: 2,
  /** A gate answers its state from a reading up to a second old: this long after a call of ours ended, the answer counts it. */
  settlesMs: 1_100,
  /**
   * How far apart the runner's checks leave for a gate that counts nothing, of every debate: the news of a loss takes milliseconds from the
   * gate, so it reaches the next check before that one leaves, and news as late as twice this still leaves the gate under `leaveAtMost`.
   */
  leavesApartMs: 250
});

/** What a gate says of its own calls to its company, as far as its count goes. */
type SaysOfItsCalls = Readonly<{ trials?: Pick<PreviewGateTrials, "clearsFrom"> }>;

/**
 * Whether a gate brings a count back to none by itself: by a small call of its own to its company, made from the first undelivered call on.
 * Where it does not, only somebody else's answered call does. A gate that does not say so does not.
 */
export function gateClearsItsCount(state: SaysOfItsCalls): boolean {
  return state.trials?.clearsFrom === 1;
}

/** Whether these gates bring their counts back by themselves: NO when one that answers does not say so, UNKNOWN when none answers. Null: a gate that does not answer. */
export function gatesClearTheirCounts(states: readonly (SaysOfItsCalls | null)[]): "YES" | "NO" | "UNKNOWN" {
  const said = states.filter((state) => state !== null);
  if (said.length === 0) return "UNKNOWN";
  return said.every(gateClearsItsCount) ? "YES" : "NO";
}
