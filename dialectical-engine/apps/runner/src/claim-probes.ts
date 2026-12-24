/**
 * HOW THE SMALL CALLS OF A PICKUP LEAVE, the ones that ask each AI of a debate whether it answers. A restart picks up many debates at the same
 * moment, and a company that refuses a call within a millisecond has each of them counted: side by side they would close its gate.
 *  - The pickups that want the same AI at the same moment share ONE question, its resend after a minute included.
 *  - The questions of different AIs behind one gate leave a moment apart, or as soon as the one before ended.
 *  - While the gate counts `GATE_COUNT.leaveAtMost`, and for a while after its last undelivered call, no question is sent: the AI is out of that
 *    debate, as it is when it does not answer. After that while one is sent again: it can bring the count back, and a debate would otherwise
 *    never seat the AI again.
 * A question tells the gate book what it met, as every call does (gate-book.ts).
 */
import { GATE_COUNT, PreviewUnbilledRefusal, providerCallGateUnsent } from "@debateai/providers";
import type { GateBook } from "./gate-book.js";

/** Well over the time between a gate's count and this runner's news of it. */
const MOMENT_MS = 1_000;
/** How long after its last undelivered call a gate that counts so many is asked nothing. */
const QUIET_MS = 300_000;

export interface ClaimProbes {
  /** `observe`'s answer, shared with everybody who asked for this AI while it is under way. */
  shared<T>(providerRef: string, observe: () => Promise<T>): Promise<T>;
  /** The fetch of one question to an AI behind `gate`. */
  fetchAt(gate: string, fetchImplementation: typeof fetch): typeof fetch;
}

export function createClaimProbes(input: Readonly<{ book: GateBook; now?: () => number }>): ClaimProbes {
  const { book } = input;
  const now = input.now ?? Date.now;
  const underWay = new Map<string, Promise<unknown>>();
  const placeAt = async (gate: string): Promise<(() => void) | null> => {
    for (;;) {
      const next = await book.look(gate, (seen): Readonly<{ place: (() => void) | null }> | Readonly<{ after: Promise<void> }> => {
        // A gate that takes no calls refuses by itself, and counts nothing.
        if (seen.state !== null && (seen.state.state !== "active" || !seen.state.windowOpen)) return { place: () => undefined };
        if (seen.unsettled) return { after: seen.changed };
        if (seen.lost >= GATE_COUNT.leaveAtMost && now() - book.lostAt(gate) < QUIET_MS) return { place: null };
        return seen.young > 0 ? { after: seen.changed } : { place: book.take(gate, MOMENT_MS) };
      });
      if ("place" in next) return next.place;
      await next.after;
    }
  };
  return Object.freeze({
    shared: <T>(providerRef: string, observe: () => Promise<T>): Promise<T> => {
      const known = underWay.get(providerRef);
      if (known !== undefined) return known as Promise<T>;
      const mine = observe().finally(() => { underWay.delete(providerRef); });
      underWay.set(providerRef, mine);
      return mine;
    },
    fetchAt: (gate: string, fetchImplementation: typeof fetch): typeof fetch => async (...asked) => {
      const place = await placeAt(gate);
      if (place === null) throw new PreviewUnbilledRefusal();
      const leftAt = book.tick();
      try {
        const response = await fetchImplementation(...asked);
        if (response.ok) book.answered(gate, leftAt);
        return response;
      } catch (error) {
        if (providerCallGateUnsent(error)) book.lost(gate, error);
        throw error;
      } finally {
        place();
      }
    }
  });
}
