/**
 * THE HEALTH CHECKS OF A DEBATE THAT IS PICKED UP, held to each gate's own count of the calls that never reached its company.
 *
 * A picked-up debate asks each of its AIs one small question first. Four AIs behind one gate whose company is away are four calls that never
 * arrive, and five close the gate until the Owner opens it. So:
 *  - How far a gate's count may go is the gate's own answer to say, read before every sending, the second one a minute after a refusal that
 *    was not billed included. A gate that brings its count back by itself gets no check from `GATE_COUNT.checksStopAt` on, or when it would
 *    count that with what is already out there: what is left belongs to a person's press. One that does not, or does not say so, is opened
 *    again by an answered call only: there a check, which goes on from a person's Start, may be the try, by the rule of a press
 *    (`createPersonGates`).
 *  - Once a check never arrived, the other AIs of its gate are asked last: after the minute one of them, once, and the rest only when that one
 *    was not lost too. So one pickup loses two calls at a gate at most.
 *  - Pickups that want the same AI at the same moment, as many do after a restart, share one question.
 *  - An AI that is not asked says nothing about its company: it is out of this debate, and no failed check is recorded for it.
 *  - Nothing is asked for a debate whose person deleted it: that is read before each look at a gate and once more when the check leaves.
 * An AI behind no gate is checked as it always was.
 */
import { TypedDomainError } from "@debateai/kernel";
import {
  GATE_COUNT, PersonGateHeld, PROVIDER_PROBE_UNBILLED_REFUSAL, createPersonGates, gateClearsItsCount, modelKeptFromText, providerCallGateUnsent, type PersonGatePort,
  type PreviewGateName, type PreviewGateState, type ProviderProbeObservation
} from "@debateai/providers";
import type { CallSubjectResolver } from "./call-lane-gateway.js";
import type { GateBook } from "./gate-book.js";
import { DEBATE_DELETED } from "./own-company-checks.js";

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

/** Whether a debate still has its private content. */
export type DebateStays = () => Promise<boolean>;

export interface PickupChecks {
  /** The checks of a debate's AIs, by provider ref. Throws DEBATE_DELETED once the debate is gone. */
  panel(providerRefs: readonly string[], stays: DebateStays): Promise<ReadonlyMap<string, PickupCheck>>;
  /** The check of one AI outside the panel. Throws the same. */
  one(providerRef: string, stays: DebateStays): Promise<PickupCheck>;
}

type Sent = Readonly<{ check: PickupCheck; lost: boolean; again: boolean }>;
/** How a check leaves for its gate, and what gives its place back. */
type WayOut = Readonly<{ leave: (call: () => Promise<Response>) => Promise<Response>; over: () => void }>;
const AT_ONCE: WayOut = Object.freeze({ leave: (call) => call(), over: () => undefined });
/** The debate this check was for was deleted meanwhile. */
const UNWANTED = Symbol("unwanted");
const NOT_ASKED: PickupCheck = Object.freeze({ state: "ABSENT", modelId: null, failureCode: PICKUP_CHECK_NOT_SENT, notAsked: true });

export function createPickupChecks(input: Readonly<{
  subjects: CallSubjectResolver;
  book: GateBook;
  fetch: typeof fetch;
  /** One sending of an AI's check through this fetch. */
  observe: (providerRef: string, fetchImplementation: typeof fetch) => Promise<Pick<ProviderProbeObservation, "state" | "modelId" | "failureCode">>;
  /** The gates of the runner's settings, and how many calls each takes beside each other (`personGatePortsOf`); their counts are the book's to read. */
  gates: Readonly<Partial<Record<PreviewGateName, Pick<PersonGatePort, "places">>>>;
  /** Whether this process may send a gate's last try: two that find their half an hour over in the same second would send two. */
  mayTryLast?: () => boolean;
  /** The minute before a second sending. */
  sleep?: (milliseconds: number) => Promise<void>;
  /** The waits and the clock of the rule of a press. */
  pause?: (milliseconds: number) => Promise<void>;
  now?: () => number;
}>): PickupChecks {
  const { book } = input;
  const sleep = input.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => { setTimeout(resolve, milliseconds); }));

  /** The gate's answer for the rule of a press, once it counts all that was lost here and nothing left for it within the last moment. */
  const settledState = async (gate: string): Promise<PreviewGateState> => {
    for (;;) {
      const seen = await book.look(gate, ({ state, unsettled, young, changed }) => ({ state, after: unsettled || young > 0 ? changed : null }));
      if (seen.state === null) throw new TypeError("GATE_STATE_UNREAD");
      if (seen.after === null) return seen.state;
      await seen.after;
    }
  };
  const presses = createPersonGates(Object.freeze(Object.fromEntries(Object.entries(input.gates).map(([gate, { places }]) =>
    [gate, Object.freeze({ state: () => settledState(gate), places, lostAt: () => book.lostAt(gate) })]))),
  input.pause, input.now, input.mayTryLast === undefined ? {} : { mayTryLast: input.mayTryLast });
  const asAPress = (gate: string): WayOut => Object.freeze({
    leave: (call: () => Promise<Response>) => presses.send(gate as PreviewGateName, () => {
      const over = book.take(gate, MOMENT_MS);
      return call().finally(over);
    }),
    over: () => undefined
  });

  /** THE ONE RULE of when a check may leave for a gate, and how; null: it is not sent. The gate's own answer picks the half that holds. */
  const wayOut = async (gate: string, stays: DebateStays): Promise<WayOut | typeof UNWANTED | null> => {
    for (;;) {
      if (!(await stays())) return UNWANTED;
      const next = await book.look(gate, (seen): Readonly<{ way: WayOut | null }> | Readonly<{ after: Promise<void> }> => {
        // A gate that is not open refuses by itself, and counts nothing.
        if (seen.state !== null && (seen.state.state !== "active" || !seen.state.windowOpen)) return { way: AT_ONCE };
        // One that cannot be read did not say that it brings its count back: the rule of a press sends it nothing.
        if (seen.state === null || !gateClearsItsCount(seen.state)) return { way: asAPress(gate) };
        if (seen.unsettled) return { after: seen.changed };
        if (seen.lost >= GATE_COUNT.checksStopAt) return { way: null };
        const out = seen.lost > 0 ? seen.underWay : seen.young;
        return out > 0 ? { after: seen.changed }
          : { way: Object.freeze({ leave: AT_ONCE.leave, over: book.take(gate, seen.lost > 0 ? TURN_MS : MOMENT_MS) }) };
      });
      if ("way" in next) return next.way;
      await next.after;
    }
  };

  /** One sending; null: the gate's count does not allow it. */
  const sendOne = async (gate: string | null, providerRef: string, stays: DebateStays): Promise<Sent | typeof UNWANTED | null> => {
    const way = gate === null ? AT_ONCE : await wayOut(gate, stays);
    if (way === null || way === UNWANTED) return way;
    let lost = false;
    const ended: { notSent: typeof UNWANTED | "HELD" | null } = { notSent: null };
    const told: typeof fetch = async (...request) => {
      try {
        return await way.leave(async () => {
          if (!(await stays())) {
            ended.notSent = UNWANTED;
            throw new TypedDomainError(DEBATE_DELETED, "The debate this question was for is gone");
          }
          const leftAt = book.tick();
          try {
            const answer = await input.fetch(...request);
            if (gate !== null && answer.ok) book.answered(gate, leftAt);
            return answer;
          } catch (error) {
            if (providerCallGateUnsent(error)) { lost = true; book.lost(gate, error); }
            throw error;
          }
        });
      } catch (error) {
        if (error instanceof PersonGateHeld) ended.notSent = "HELD";
        throw error;
      }
    };
    try {
      const { state, modelId, failureCode } = await input.observe(providerRef, told);
      if (ended.notSent !== null) return ended.notSent === UNWANTED ? UNWANTED : null;
      return { check: Object.freeze({ state, modelId, failureCode }), lost, again: failureCode === PROVIDER_PROBE_UNBILLED_REFUSAL };
    } finally {
      way.over();
    }
  };
  const underWay = new Map<string, Promise<Sent | typeof UNWANTED | null>>();
  /** The same, joined by whoever wants the same AI while it is under way or waits for its place. */
  const send = async (gate: string | null, providerRef: string, stays: DebateStays): Promise<Sent | null> => {
    for (;;) {
      const there = await stays().catch(() => null);
      if (there === null) return null;
      if (!there) throw new TypedDomainError(DEBATE_DELETED, "Private content is no longer available");
      let sent = underWay.get(providerRef);
      if (sent === undefined) {
        sent = sendOne(gate, providerRef, () => stays().catch(() => false)).finally(() => { underWay.delete(providerRef); });
        underWay.set(providerRef, sent);
      }
      const seen = await sent;
      // The debate it was for is gone: whoever joined it asks for itself.
      if (seen !== UNWANTED) return seen;
    }
  };
  /** An AI whose company the Provider Register does not list waits for no gate: its check ends in this server's own guard, never sent. */
  const gateOf = (providerRef: string): string | null => {
    const { gate, model } = input.subjects.subjectOf(providerRef);
    return modelKeptFromText(model) ? null : gate;
  };

  const one = async (providerRef: string, stays: DebateStays): Promise<PickupCheck> => {
    const gate = gateOf(providerRef);
    const first = await send(gate, providerRef, stays);
    if (first === null) return NOT_ASKED;
    if (!first.again) return first.check;
    await sleep(SECOND_SENDING_AFTER_MS);
    return (await send(gate, providerRef, stays))?.check ?? first.check;
  };

  return Object.freeze({
    one,
    async panel(providerRefs: readonly string[], stays: DebateStays): Promise<ReadonlyMap<string, PickupCheck>> {
      const checks = new Map<string, PickupCheck>();
      /** The gates a check of this pickup was lost at: the AI it was for, and the others, asked last. */
      const lostAt = new Map<string, { readonly first: string; readonly last: string[] }>();
      for (const providerRef of providerRefs) {
        const gate = gateOf(providerRef);
        const met = gate === null ? undefined : lostAt.get(gate);
        if (met !== undefined) { met.last.push(providerRef); continue; }
        const sent = await send(gate, providerRef, stays);
        if (sent === null) { checks.set(providerRef, NOT_ASKED); continue; }
        checks.set(providerRef, sent.check);
        if (sent.lost && gate !== null) { lostAt.set(gate, { first: providerRef, last: [] }); continue; }
        if (!sent.again) continue;
        await sleep(SECOND_SENDING_AFTER_MS);
        const again = await send(gate, providerRef, stays);
        if (again !== null) checks.set(providerRef, again.check);
        if (again?.lost === true && gate !== null) lostAt.set(gate, { first: providerRef, last: [] });
      }
      if (lostAt.size === 0) return checks;
      await sleep(SECOND_SENDING_AFTER_MS);
      for (const [gate, { first, last }] of lostAt) {
        let losses = 1;
        // The others before the one that was lost: an answer from any of them brings the count back, and its second sending with it.
        for (const providerRef of [...last, first]) {
          const sent = losses >= LOSSES_AT_MOST ? null : await send(gate, providerRef, stays);
          if (sent === null) { if (providerRef !== first) checks.set(providerRef, NOT_ASKED); continue; }
          checks.set(providerRef, sent.check);
          if (sent.lost) losses += 1;
        }
      }
      return checks;
    }
  });
}
