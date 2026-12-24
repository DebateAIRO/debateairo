/*
 * The owner's Delete of a private debate on the stand-in (DELETE /v1/debates/:id and GET /v1/debates/:id/deletion), with every way it can
 * go, so each state of the page can be seen. `/__mock/set?delete=…` picks it and forgets what was deleted before. As on the API, the press
 * needs a step-up grant given for exactly this debate, and a kept one is finished by the site: from the press on, the debate is in no list
 * and no route reads it. DONE: gone within the press. SLOW: kept, still in use for some seconds, then unreadable, then gone. STAYS: kept and
 * unreadable, never gone (to look at). BUSY: could not be kept twice, then as SLOW. LOST: two answers never reach the page and nothing was
 * kept, then as SLOW. LOST_KEPT: the first answer never reaches the page though the press was kept. DOWN: no answer ever comes. PUBLIC: it
 * went public a moment before. OFF: deleting is switched off.
 */

export const DELETE_MODES = ["DONE", "SLOW", "STAYS", "BUSY", "LOST", "LOST_KEPT", "DOWN", "PUBLIC", "OFF"] as const;
export type DeleteMode = (typeof DELETE_MODES)[number];

const MARKING_MS = 4_000;
const GONE_AFTER_MS = 12_000;
/** How many presses go unanswered or unkept before one is kept (BUSY, LOST). */
const FAILS = 2;

export type DeleteAnswer = Readonly<{ status: number; body: Record<string, unknown> }> | "NO_ANSWER";

export function deleteMock() {
  let mode: DeleteMode = "DONE";
  const asked = new Map<string, number>();
  const confirmed = new Map<string, string>();
  const presses = new Map<string, number>();
  const refusal = (status: number, error: string): DeleteAnswer => ({ status, body: { error, message: error } });
  const stateOf = (runId: string, now: number): "MARKING" | "MARKED" | "DONE" | null => {
    const at = asked.get(runId);
    if (at === undefined) return null;
    if (mode === "DONE") return "DONE";
    const age = now - at;
    return age < MARKING_MS ? "MARKING" : age < GONE_AFTER_MS || mode === "STAYS" ? "MARKED" : "DONE";
  };
  return {
    mode: (): DeleteMode => mode,
    set(next: DeleteMode): void {
      mode = next;
      asked.clear();
      confirmed.clear();
      presses.clear();
    },
    /** Asked for and kept: no route reads this debate any more. */
    deleted: (runId: string): boolean => asked.has(runId),
    /** `takeGrant` uses the confirmation up, so an accepted one is remembered: the page may send the same press again. */
    press(runId: string, token: unknown, takeGrant: (token: unknown) => boolean, now = Date.now()): DeleteAnswer {
      if (mode === "DOWN") return "NO_ANSWER";
      if (mode === "OFF") return refusal(503, "ACCOUNT_ERASURE_UNAVAILABLE");
      if (typeof token !== "string") return refusal(400, "MALFORMED_REQUEST");
      if (confirmed.get(token) !== runId) {
        if (!takeGrant(token)) return refusal(404, "NOT_FOUND");
        confirmed.set(token, runId);
      }
      if (mode === "PUBLIC") return refusal(409, "DEBATE_MUST_BE_PRIVATE");
      const count = (presses.get(runId) ?? 0) + 1;
      presses.set(runId, count);
      if (count <= FAILS && mode === "BUSY") return refusal(503, "DELETE_NOT_KEPT");
      if (count <= FAILS && mode === "LOST") return "NO_ANSWER";
      if (!asked.has(runId)) asked.set(runId, now);
      if (count === 1 && mode === "LOST_KEPT") return "NO_ANSWER";
      return stateOf(runId, now) === "DONE" ? { status: 200, body: { status: "CLEANED" } } : { status: 202, body: { status: "PENDING" } };
    },
    read(runId: string, now = Date.now()): DeleteAnswer {
      if (mode === "DOWN") return "NO_ANSWER";
      const state = stateOf(runId, now);
      return state === null ? refusal(404, "NOT_FOUND")
        : { status: 200, body: { state, asked_at: new Date(asked.get(runId)!).toISOString() } };
    }
  };
}
