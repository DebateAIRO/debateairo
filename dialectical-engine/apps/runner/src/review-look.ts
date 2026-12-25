import { TypedDomainError } from "@debateai/kernel";
import type { ProviderCallRequest } from "@debateai/providers";

/**
 * THE LOOK AT THE TEAM'S REVIEW BETWEEN A TURN'S CALLS (the end game, stage 2). A dig's AIs are given, of other people's work, only what the public page
 * shows. The runner asks before a turn and before it stores; a turn also has calls between the two (a check, a repair, a backup), each of which would be
 * handed the material the turn began with. So the lane's own look (`TreeUpdatePorts.reviewSeen`) is asked before every packet too.
 *
 * WHERE. On the two hooks a request already carries, so every packet passes, whoever makes it: `vendorPacketOf`, before a packet is made or counted by the
 * AI's own company (a first ask, a patch, a full re-ask, a backup), and `admitAttempt`, right before it is sent (after a wait between two tries, and for
 * the copy call of a reply broken in form, which the first hook does not reach). An answer replayed from the record is no packet: nothing is asked.
 *
 * STOPPED STAYS STOPPED. The writers and the gateway take a refused call for a failed one and go on to the next AI, or serve an earlier draft. So the first
 * look that says "reviewed", or that fails, is kept: every later packet of the turn is refused with no further read, and the turn asks `goOn` before it
 * uses what came back.
 *
 * A LOOK THAT FAILS stops the turn too: nobody knows whether the words still stand, so no AI is given them. It is a failure on our side, so the turn waits
 * for a later try, which is handed what was answered from the record, free.
 */

/** What the look found. ENDS: the turn's row says so, under this code, with no text. LEAVES: the lane waits, or closes its round, on this error. */
export type ReviewSeen = Readonly<{ kind: "ENDS"; failureCode: string }> | Readonly<{ kind: "LEAVES"; error: Error }>;
export type ReviewLook = () => Promise<ReviewSeen | null>;

export type ReviewWatch = Readonly<{
  /** The request, each of its packets looked at first. Without a look: the request as it is. */
  looked: (request: ProviderCallRequest) => ProviderCallRequest;
  /** Looks once more, with no packet: before the turn's text is stored. */
  look: () => Promise<void>;
  /** Throws when an earlier look stopped the turn. */
  goOn: () => void;
  /** Whether a look stopped the turn: it found something, or it failed. */
  stopped: () => boolean;
  /** What the look found; null: nothing, or the look itself failed. */
  seen: () => ReviewSeen | null;
}>;

export function reviewWatch(ask: ReviewLook | undefined): ReviewWatch {
  let [found, stop]: [ReviewSeen | null, Readonly<{ error: unknown }> | null] = [null, null];
  const goOn = (): void => { if (stop !== null) throw stop.error; };
  const look = async (): Promise<void> => {
    if (stop === null && ask !== undefined) {
      try {
        found = await ask();
        if (found !== null) stop = { error: found.kind === "LEAVES" ? found.error : new TypedDomainError(found.failureCode, "The page was reviewed while the turn was being written") };
      } catch (error) {
        stop = { error };
      }
    }
    goOn();
  };
  const looked = (request: ProviderCallRequest): ProviderCallRequest => ask === undefined ? request : {
    ...request,
    vendorPacketOf: async (packet, count) => {
      await look();
      return request.vendorPacketOf === undefined ? packet : request.vendorPacketOf(packet, count);
    },
    admitAttempt: async (attempt) => {
      await look();
      await request.admitAttempt?.(attempt);
    }
  };
  return Object.freeze({ looked, look, goOn, stopped: () => stop !== null, seen: () => found });
}
