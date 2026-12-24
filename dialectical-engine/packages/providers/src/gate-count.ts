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
