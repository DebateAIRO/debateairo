import type { PreviewGateName, PreviewGateState, PreviewGateStatePort } from "@debateai/providers";
import { PERSON_GATE } from "./person-gates.js";

/** The count at which a gate gets no call of the website's server any more: the next one that failed would stop it. */
export const GATE_COUNT_LIMIT = PERSON_GATE.lastTryAt + 1;

export type GateCountLine = Readonly<{ event: "api.gate_count"; outcome: "AT_ITS_LIMIT" | "LEFT_ITS_LIMIT"; gate: PreviewGateName; state: string; count: number; at: string }>;

/**
 * A gate at its limit is still open, so nothing else tells the team that the website's calls through it have ended, also with its vendor
 * back. Every reading of a gate's state that passes here is looked at: one line when a gate is first seen at its limit, and one when it is
 * first seen away from it (its count gone, or the gate stopped). A name, a word, a number and a time; no call is made for it.
 */
export function createGateCountLog(line: (line: GateCountLine) => void, clock: () => Date = () => new Date()) {
  const atLimit = new Set<PreviewGateName>();
  const seen = (gate: PreviewGateName, { state, counts: { unsent_streak: count } }: PreviewGateState): void => {
    const now = state === "active" && count === GATE_COUNT_LIMIT;
    if (now === atLimit.has(gate)) return;
    if (now) atLimit.add(gate);
    else atLimit.delete(gate);
    line(Object.freeze({ event: "api.gate_count", outcome: now ? "AT_ITS_LIMIT" : "LEFT_ITS_LIMIT", gate, state, count, at: clock().toISOString() }));
  };
  return Object.freeze({
    /** The same ports, whose readings are looked at. */
    over<Port extends Pick<PreviewGateStatePort, "state">>(ports: Readonly<Partial<Record<PreviewGateName, Port>>>): Readonly<Partial<Record<PreviewGateName, Port>>> {
      return Object.freeze(Object.fromEntries(Object.entries(ports).map(([gate, port]) => [gate, Object.freeze({ ...port, state: async (signal?: AbortSignal) => {
        const state = await port.state(signal);
        if (state.provider === gate) seen(gate as PreviewGateName, state);
        return state;
      } })]))) as Readonly<Partial<Record<PreviewGateName, Port>>>;
    }
  });
}
