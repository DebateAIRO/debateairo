/**
 * HOW THE SMALL CALLS OF A PICKUP LEAVE, the ones that ask each AI of a debate whether it answers. A pickup goes on from a person's own Start, so
 * they keep the rule of a person's press (`createPersonGates`): at a count of none or one they go at once, at two two minutes after the last failure,
 * at three half an hour after it and with nothing else out to that gate, and at four never. One that may not go ends as a gate that is
 * shut does, with nothing sent: the AI is out of that debate, as it is when it does not answer.
 *
 * A restart picks up many debates at the same moment, so the pickups that want the same AI then share ONE question, its resend after a minute
 * included: each by itself would use up a try.
 *
 * The rule reads each gate's count through the gate book (gate-book.ts), which knows what this process lost before the gate's own answer
 * shows it, and when. A question waits out the moment after a check left for the same gate, as the checks wait for it, and
 * it tells the book what it met.
 */
import { createPersonGates, providerCallGateUnsent, type PersonGatePort, type PreviewGateName, type PreviewGateState } from "@debateai/providers";
import type { GateBook } from "./gate-book.js";

/** Well over the time between a gate's count and this runner's news of it. */
const MOMENT_MS = 1_000;

export interface ClaimProbes {
  /** `observe`'s answer, shared with everybody who asked for this AI while it is under way. */
  shared<T>(providerRef: string, observe: () => Promise<T>): Promise<T>;
  /** The fetch of one question to an AI behind `gate`: let through, or ended with nothing sent. */
  fetchAt(gate: PreviewGateName, fetchImplementation: typeof fetch): typeof fetch;
}

export function createClaimProbes(input: Readonly<{
  book: GateBook;
  /** The gates of the runner's settings, and how many calls each takes beside each other (`personGatePortsOf`); their counts are the book's to read. */
  gates: Readonly<Partial<Record<PreviewGateName, Pick<PersonGatePort, "places">>>>;
  /** Whether this process may send a gate's last try: two that find their half an hour over in the same second would send two. */
  mayTryLast?: () => boolean;
  pause?: (milliseconds: number) => Promise<void>;
  now?: () => number;
}>): ClaimProbes {
  const { book } = input;
  const underWay = new Map<string, Promise<unknown>>();
  /** The gate's answer, once it counts all that was lost here and nothing left for it within the last moment: that may be lost beside this one. */
  const stateOf = async (gate: PreviewGateName): Promise<PreviewGateState> => {
    for (;;) {
      const seen = await book.look(gate, ({ state, unsettled, young, changed }) => ({ state, after: unsettled || young > 0 ? changed : null }));
      if (seen.state === null) throw new TypeError("GATE_STATE_UNREAD");
      if (seen.after === null) return seen.state;
      await seen.after;
    }
  };
  const gates = createPersonGates(Object.freeze(Object.fromEntries(Object.entries(input.gates).map(([gate, { places }]) =>
    [gate, Object.freeze({ state: () => stateOf(gate as PreviewGateName), places, lostAt: () => book.lostAt(gate) })]))),
  input.pause, input.now, input.mayTryLast === undefined ? {} : { mayTryLast: input.mayTryLast });
  return Object.freeze({
    shared: <T>(providerRef: string, observe: () => Promise<T>): Promise<T> => {
      const known = underWay.get(providerRef);
      if (known !== undefined) return known as Promise<T>;
      const mine = observe().finally(() => { underWay.delete(providerRef); });
      underWay.set(providerRef, mine);
      return mine;
    },
    fetchAt: (gate: PreviewGateName, fetchImplementation: typeof fetch): typeof fetch => (asked, init) => gates.send(gate, async () => {
      const place = book.take(gate, MOMENT_MS);
      const leftAt = book.tick();
      try {
        const response = await fetchImplementation(asked, init);
        if (response.ok) book.answered(gate, leftAt);
        return response;
      } catch (error) {
        if (providerCallGateUnsent(error)) book.lost(gate, error);
        throw error;
      } finally {
        place();
      }
    }, init?.signal ?? undefined)
  });
}
