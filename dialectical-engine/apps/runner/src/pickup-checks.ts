/**
 * THE HEALTH CHECKS OF A DEBATE THAT IS PICKED UP, held to each gate's own count of the calls that never reached its company.
 *
 * A picked-up debate asks each of its AIs one small question first. Four AIs behind one gate whose company is away are four calls that never
 * arrive, and five close the gate until the Owner opens it. So:
 *  - No check leaves for a gate that counts `GATE_COUNT.checksStopAt`, or would with what is already out there; its second sending, a
 *    minute after a refusal that was not billed, reads the count again. What is left of a count belongs to a person's press.
 *  - Once a check never arrived, the other AIs of its gate are asked last: after the minute one of them, once, and the rest only when that one
 *    was not lost too. So one pickup loses two calls at a gate at most.
 *  - Pickups that want the same AI at the same moment, as many do after a restart, share one question.
 *  - An AI that is not asked says nothing about its company: it is out of this debate, and no failed check is recorded for it.
 * An AI behind no gate is checked as it always was.
 */
import { GATE_COUNT, PROVIDER_PROBE_UNBILLED_REFUSAL, providerCallGateUnsent, type ProviderProbeObservation } from "@debateai/providers";
import type { CallSubjectResolver } from "./call-lane-gateway.js";
import type { GateBook } from "./gate-book.js";

/** The failure of an AI that was not asked. */
export const PICKUP_CHECK_NOT_SENT = "CLAIM_CHECK_NOT_SENT";
/** A refusal that was not billed gets one more sending after this long, as every call does. */
const SECOND_SENDING_AFTER_MS = 60_000;
/** Well over the time between a gate's count and this runner's news of it. A check that ends sooner makes room at once. */
const MOMENT_MS = 1_000;
/** Beside a count, how long a check holds the next one back: a company that refuses connections is known within it. */
const TURN_MS = 7_000;
/** What one pickup may lose at a gate, whatever the gate cleared in between. */
const LOSSES_AT_MOST = 2;

export type PickupCheck = Readonly<{ state: "HEALTHY" | "ABSENT"; modelId: string | null; failureCode: string | null; notAsked?: true }>;

export interface PickupChecks {
  /** The checks of a debate's AIs, by provider ref. */
  panel(providerRefs: readonly string[]): Promise<ReadonlyMap<string, PickupCheck>>;
  /** The check of one AI outside the panel. */
  one(providerRef: string): Promise<PickupCheck>;
}

type Sent = Readonly<{ check: PickupCheck; lost: boolean; again: boolean }>;
const NOT_ASKED: PickupCheck = Object.freeze({ state: "ABSENT", modelId: null, failureCode: PICKUP_CHECK_NOT_SENT, notAsked: true });

export function createPickupChecks(input: Readonly<{
  subjects: CallSubjectResolver;
  book: GateBook;
  fetch: typeof fetch;
  /** One sending of an AI's check through this fetch. */
  observe: (providerRef: string, fetchImplementation: typeof fetch) => Promise<Pick<ProviderProbeObservation, "state" | "modelId" | "failureCode">>;
  sleep?: (milliseconds: number) => Promise<void>;
}>): PickupChecks {
  const { book } = input;
  const sleep = input.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => { setTimeout(resolve, milliseconds); }));

  /** A place for one check, once it may leave; null: it is not sent. */
  const placeAt = async (gate: string): Promise<(() => void) | null> => {
    for (;;) {
      const next = await book.look(gate, (seen): Readonly<{ place: (() => void) | null }> | Readonly<{ after: Promise<void> }> => {
        // A gate that is not open refuses by itself, and counts nothing.
        if (seen.state !== null && (seen.state.state !== "active" || !seen.state.windowOpen)) return { place: () => undefined };
        if (seen.unsettled) return { after: seen.changed };
        if (seen.lost >= GATE_COUNT.checksStopAt) return { place: null };
        const out = seen.lost > 0 ? seen.underWay : seen.young;
        return out > 0 ? { after: seen.changed } : { place: book.take(gate, seen.lost > 0 ? TURN_MS : MOMENT_MS) };
      });
      if ("place" in next) return next.place;
      await next.after;
    }
  };

  /** One sending; null: the gate's count does not allow it. */
  const sendOne = async (gate: string | null, providerRef: string): Promise<Sent | null> => {
    const place = gate === null ? () => undefined : await placeAt(gate);
    if (place === null) return null;
    let lost = false;
    const told: typeof fetch = async (...request) => {
      const leftAt = book.tick();
      try {
        const answer = await input.fetch(...request);
        if (gate !== null) book.answered(gate, leftAt);
        return answer;
      } catch (error) {
        if (providerCallGateUnsent(error)) { lost = true; book.lost(gate, error); }
        throw error;
      }
    };
    try {
      const { state, modelId, failureCode } = await input.observe(providerRef, told);
      return { check: Object.freeze({ state, modelId, failureCode }), lost, again: failureCode === PROVIDER_PROBE_UNBILLED_REFUSAL };
    } finally {
      place();
    }
  };
  const underWay = new Map<string, Promise<Sent | null>>();
  /** The same, joined by whoever wants the same AI while it is under way or waits for its place. */
  const send = (gate: string | null, providerRef: string): Promise<Sent | null> => {
    const known = underWay.get(providerRef);
    if (known !== undefined) return known;
    const mine = sendOne(gate, providerRef).finally(() => { underWay.delete(providerRef); });
    underWay.set(providerRef, mine);
    return mine;
  };
  const gateOf = (providerRef: string): string | null => input.subjects.subjectOf(providerRef).gate;

  const one = async (providerRef: string): Promise<PickupCheck> => {
    const gate = gateOf(providerRef);
    const first = await send(gate, providerRef);
    if (first === null) return NOT_ASKED;
    if (!first.again) return first.check;
    await sleep(SECOND_SENDING_AFTER_MS);
    return (await send(gate, providerRef))?.check ?? first.check;
  };

  return Object.freeze({
    one,
    async panel(providerRefs: readonly string[]): Promise<ReadonlyMap<string, PickupCheck>> {
      const checks = new Map<string, PickupCheck>();
      /** The gates a check of this pickup was lost at: the AI it was for, and the others, asked last. */
      const lostAt = new Map<string, { readonly first: string; readonly last: string[] }>();
      for (const providerRef of providerRefs) {
        const gate = gateOf(providerRef);
        const met = gate === null ? undefined : lostAt.get(gate);
        if (met !== undefined) { met.last.push(providerRef); continue; }
        const sent = await send(gate, providerRef);
        if (sent === null) { checks.set(providerRef, NOT_ASKED); continue; }
        checks.set(providerRef, sent.check);
        if (sent.lost && gate !== null) { lostAt.set(gate, { first: providerRef, last: [] }); continue; }
        if (!sent.again) continue;
        await sleep(SECOND_SENDING_AFTER_MS);
        const again = await send(gate, providerRef);
        if (again !== null) checks.set(providerRef, again.check);
        if (again?.lost === true && gate !== null) lostAt.set(gate, { first: providerRef, last: [] });
      }
      if (lostAt.size === 0) return checks;
      await sleep(SECOND_SENDING_AFTER_MS);
      for (const [gate, { first, last }] of lostAt) {
        let losses = 1;
        // The others before the one that was lost: an answer from any of them brings the count back, and its second sending with it.
        for (const providerRef of [...last, first]) {
          const sent = losses >= LOSSES_AT_MOST ? null : await send(gate, providerRef);
          if (sent === null) { if (providerRef !== first) checks.set(providerRef, NOT_ASKED); continue; }
          checks.set(providerRef, sent.check);
          if (sent.lost) losses += 1;
        }
      }
      return checks;
    }
  });
}
