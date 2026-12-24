import { GATE_COUNT } from "./gate-count.js";
import { createPreviewGateStateRpcPort, type PreviewGateState, type PreviewGateStatePort } from "./preview-gate-state.js";
import { PreviewGateUnavailable, previewGateSocket, providerCallGateUnsent, type PreviewGateName } from "./preview-test.js";
import type { PreviewGateSettings } from "./preview-line-up.js";
import { PREVIEW_PROVIDER_NAMES, previewModelRow } from "./preview-models.js";
import { createPreviewRemainingRpcPort } from "./preview-remaining.js";

/** A call that is worth sending only for so long, and whose caller wants to know when it really goes. It is never cut once it has gone, for it is paid. */
export type PersonGateGoes = Readonly<{
  /** Asked at each look and once more in the moment it would go: no longer wanted, it is not let through. */
  wanted(): boolean;
  /** It goes now. Never told of a call that is not let through. */
  left(): void;
}>;
/** `fetch` whose calls to a model each go through the guard; `goes`: the same for a call that is wanted only for so long. */
export type PersonGateFetch = typeof fetch & Readonly<{ goes(goes: PersonGateGoes): typeof fetch }>;

/**
 * The spending gates before every call the website's server makes to an AI: those of a person's press before Start, Start's own look at
 * which AIs answer, the support chat, the Report button and the content checks. The runner's small calls at the pickup of a debate, which ask
 * each of its AIs whether it answers, go on from a person's Start and keep the same rule (apps/runner/src/pickup-checks.ts) at a gate that
 * does not clear its own count. A gate counts the calls that never reached its vendor. At four with no answer in between it holds everybody's
 * calls back and makes a small one of its own; when that one fails too it stops, for everybody, until a later call of its own is answered or
 * the Owner opens it. One press asks several AIs, and each of them once more a minute later, so with a vendor out of reach a press or two
 * could bring its gate there. So each call asks its gate for its own count first:
 *
 *  - a gate that is stopped, whose window is shut, or that does not answer gets no call;
 *  - at a count of four none either: the gate would hold it back, and its own call decides;
 *  - at one to three one call goes through as a try, and the others wait for how it ends: answered, the count is gone and all of them go;
 *    not answered, none of them does. Only an answered call sets a count back, so a gate must get a try, and it has only four: at one the
 *    try goes at once, at two and at three only some time after the last failure (`tryAfterMs`), so that the presses of a whole outage
 *    of half an hour do not use them up and leave the gate at four with its vendor back. The debates' own checks keep the same count in
 *    another process, so the last try goes only while no call of anybody's is out, and only from the one server that `mayTryLast` names:
 *    a gate does not say when its last call failed, so two servers would each find their half an hour over in the same second;
 *  - at none all of them go, but never so many beside each other that all of them failing could bring the count to more than three: one press
 *    at the start of an outage then leaves the gate its last try.
 *
 * A question to the support chat and a report on a public page are presses too, with the same tries: neither has a backup AI, so without
 * them nothing would find the vendor back. The content checks nobody pressed for, which have backups, get none from a count of two on
 * (`othersUpTo`): made again and again, they would use up those tries.
 *
 * A call that is not let through ends as one to a gate that is shut does (PersonGateHeld): nothing sent, nothing paid, not sent again.
 * One book for all the presses of this process; the count is the gate's own, so it holds across restarts.
 */
export interface PersonGates {
  /** One call to a gate, when the gate may have it. `signal`: the caller no longer wants it, also once it has gone. `upTo`: the highest count at which it may be the try. */
  send<T>(gate: PreviewGateName, call: () => Promise<T>, signal?: AbortSignal, upTo?: number, goes?: PersonGateGoes): Promise<T>;
  /** `fetch` whose calls to a model each go through `send`. */
  behind(send: typeof fetch, upTo?: number): PersonGateFetch;
}

/** A call the guard did not let through. Every reader takes it for a gate that is shut; unlike that one, it surely reserved nothing. */
export class PersonGateHeld extends PreviewGateUnavailable {}

/**
 * What the guard asks a gate: its state, and how many calls it takes beside each other before the next ones wait in its queue. `lostAt`: when
 * a call this process sent past the guard was last not delivered, where such calls are known; the gate itself does not say when.
 */
export type PersonGatePort = Readonly<{ state: PreviewGateStatePort["state"]; places(): Promise<number>; lostAt?(): number }>;
export type PersonGatePorts = Readonly<Partial<Record<PreviewGateName, PersonGatePort>>>;

export const PERSON_GATE = Object.freeze({
  /** The highest count, with everything of ours that is out and could still fail by itself, at which one call more may go. */
  lastTryAt: GATE_COUNT.leaveAtMost,
  /** The highest count at which a call of a road that no person pressed for may go. */
  othersUpTo: GATE_COUNT.checksStopAt - 1,
  /** The same for a gate that counts none. */
  lastAtNone: 2,
  /** How long after the last failure a try may go, at a count of one, two and three. */
  tryAfterMs: Object.freeze([0, 120_000, 1_800_000] as const),
  /** A vendor that a call was sent to this long ago was reached (the gate gives up connecting after 15 s). */
  reachedAfterMs: 16_000,
  /** The longest a call waits in the gate's own queue for a place. */
  queuedAtMostMs: 60_000,
  /** The longest a call waits here for a try to reach its vendor. Once one has, the vendor is there, and the call waits on for its answer. */
  tryWaitMs: 20_000,
  /** The longest a call waits here in all: what it could have waited in the gate's queue, and for the vendor to be reached. */
  waitMs: 80_000,
  /** Between two looks at a gate a call waits for. */
  lookAgainMs: 250
});

/** What the guard is told of the server it runs in. */
export type PersonGateServer = Readonly<{
  /** Whether this is the one server of the site that may send a gate's last try. */
  mayTryLast?(): boolean;
}>;

/**
 * One call of ours that is out. Calls the gate holds beside each other when the first of them fails count once together; one still in its
 * queue then is sent after, and counts again. `heldAt`: when a reading of the gate showed that ours are held and none is in the queue.
 */
type Out = { readonly since: number; heldAt: number | null; gone: boolean };
/** One gate, as this process knows it: its own calls that are out, when its last ones ended, and its count with the time of its last failure. */
interface Book {
  readonly out: Set<Out>;
  unsent: number;
  unsentAt: number | null;
  answeredAt: number | null;
  counted: Readonly<{ count: number; since: number }> | null;
  readAt: number;
}

const WAIT = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

export function createPersonGates(ports: PersonGatePorts, pause: (ms: number) => Promise<void> = WAIT, now: () => number = () => Date.now(),
  server: PersonGateServer = {}): PersonGates {
  const books = new Map<PreviewGateName, Book>();
  const bookOf = (gate: PreviewGateName): Book => {
    const kept = books.get(gate) ?? { out: new Set(), unsent: 0, unsentAt: null, answeredAt: null, counted: null, readAt: 0 };
    books.set(gate, kept);
    return kept;
  };
  /** One reading that fails is made again once the gate looks anew (it keeps a reading for a second, also one that failed). */
  const stateOf = async (gate: PreviewGateName): Promise<PreviewGateState> => {
    const port = ports[gate];
    if (port === undefined) throw new PersonGateHeld();
    const state = await port.state().catch(async () => {
      await pause(GATE_COUNT.settlesMs);
      return port.state();
    }).catch(() => { throw new PersonGateHeld(); });
    if (state.provider !== gate || state.state !== "active" || !state.windowOpen) throw new PersonGateHeld();
    return state;
  };
  /**
   * Whether it is too soon after the last failure for a try. A failure of ours has its own time. A count seen to grow by others' calls grew
   * just now; of one found there the first time, or after nobody looked for so long, nobody knows the age, and it is taken as old enough for
   * the second try and not for the third.
   */
  const tooSoon = (book: Book, count: number, asked: number, lostAt: number): boolean => {
    const last = Math.max(book.unsentAt ?? Number.NEGATIVE_INFINITY, lostAt);
    const ours = last >= book.readAt ? last : null;
    const unread = book.counted === null || asked - book.readAt >= PERSON_GATE.tryAfterMs[1];
    book.readAt = asked;
    if (count === 0) {
      book.counted = Object.freeze({ count, since: now() });
      return false;
    }
    if (ours !== null) book.counted = Object.freeze({ count, since: ours });
    else if (book.counted?.count !== count) book.counted = Object.freeze({ count, since: unread ? now() - PERSON_GATE.tryAfterMs[1] : now() });
    return now() - book.counted!.since < PERSON_GATE.tryAfterMs[count - 1]!;
  };
  /** Whether a reading made now may still be from before `at`. */
  const unsettled = (at: number | null): boolean => at !== null && now() - at < GATE_COUNT.settlesMs;
  const reached = (one: Out): boolean => now() - (one.heldAt ?? one.since + PERSON_GATE.queuedAtMostMs) >= PERSON_GATE.reachedAfterMs;
  /** Ours that were out before this reading was made are held by the gate when it has a place for each of them, were they all in its queue. */
  const markHeld = async (gate: PreviewGateName, book: Book, asked: number, inFlight: number): Promise<void> => {
    const before = [...book.out].filter((one) => one.heldAt === null && asked - one.since >= GATE_COUNT.settlesMs);
    if (before.length === 0) return;
    const places = await ports[gate]!.places().catch(() => 0);
    if (inFlight + before.length <= places) for (const one of before) one.heldAt = now();
  };
  const send = async <T>(gate: PreviewGateName, call: () => Promise<T>, signal?: AbortSignal, upTo: number = PERSON_GATE.lastTryAt,
    goes?: PersonGateGoes): Promise<T> => {
    const book = bookOf(gate);
    const stillWanted = (): void => {
      signal?.throwIfAborted();
      if (goes?.wanted() === false) throw new PersonGateHeld();
    };
    const began = now();
    /** The count this call found first, when there was one, and when. */
    let found: Readonly<{ count: number; at: number }> | null = null;
    for (;;) {
      stillWanted();
      if (unsettled(book.unsentAt)) await pause(Math.max(1, book.unsentAt! + GATE_COUNT.settlesMs - now()));
      const unsent = book.unsent;
      const asked = now();
      const { counts: { unsent_streak: count, in_flight: inFlight } } = await stateOf(gate);
      if (count > Math.min(upTo, PERSON_GATE.lastTryAt)) throw new PersonGateHeld();
      await markHeld(gate, book, asked, inFlight);
      stillWanted();
      // One of ours failed during the reading: it may not be in it.
      if (book.unsent !== unsent) continue;
      const early = tooSoon(book, count, asked, ports[gate]?.lostAt?.() ?? Number.NEGATIVE_INFINITY)
        || (count === PERSON_GATE.lastTryAt && server.mayTryLast?.() === false);
      for (const one of book.out) if (one.gone && reached(one)) book.out.delete(one);
      // All of ours that are held together count once, also those whose vendor answers with a refusal later on; every other one by itself.
      const open = [...book.out].filter((one) => !reached(one)).length;
      const apart = [...book.out].filter((one) => one.heldAt === null && !reached(one)).length;
      const worst = count + apart + (apart < book.out.size ? 1 : 0);
      if (count === 0) {
        if (worst <= PERSON_GATE.lastAtNone) break;
      } else if (!unsettled(book.answeredAt)) {
        if (found !== null && count > found.count) throw new PersonGateHeld();
        found ??= Object.freeze({ count, at: now() });
        if (early && book.out.size === 0) throw new PersonGateHeld();
        // The last try waits for the calls of others that are out: one of them may be a try too, and both failing would be the fifth.
        if (!early && open === 0 && worst <= PERSON_GATE.lastTryAt && (count < PERSON_GATE.lastTryAt || inFlight === 0)) break;
        if (now() - found.at >= PERSON_GATE.tryWaitMs && ![...book.out].some(reached)) throw new PersonGateHeld();
      }
      if (now() - began >= PERSON_GATE.waitMs) throw new PersonGateHeld();
      await pause(PERSON_GATE.lookAgainMs);
    }
    // Nothing is awaited between the look above and here, so no other call can have gone in between.
    const one: Out = { since: now(), heldAt: null, gone: false };
    book.out.add(one);
    goes?.left();
    try {
      const value = await call();
      book.answeredAt = now();
      book.out.delete(one);
      return value;
    } catch (error) {
      if (providerCallGateUnsent(error)) {
        book.unsent += 1;
        book.unsentAt = now();
      }
      // Its caller has gone, but the gate may still be trying to reach the vendor: it counts as out until that is over.
      if (signal?.aborted === true) one.gone = true;
      else book.out.delete(one);
      throw error;
    }
  };
  /** The gate of a call by the model it names; null for a request with none, which the guarded fetch refuses or counts by itself. */
  const gateOf = (init: RequestInit | undefined): PreviewGateName | null => {
    if (typeof init?.body !== "string") return null;
    try {
      const { model } = JSON.parse(init.body) as { model?: unknown };
      return previewModelRow(model)?.provider ?? null;
    } catch {
      return null;
    }
  };
  return Object.freeze({
    send,
    behind: (next: typeof fetch, upTo?: number): PersonGateFetch => {
      const guarded = (goes?: PersonGateGoes): typeof fetch => (input, init) => {
        const gate = gateOf(init);
        if (gate !== null) return send(gate, () => next(input, init), init?.signal ?? undefined, upTo, goes);
        goes?.left();
        return next(input, init);
      };
      return Object.assign(guarded(), { goes: guarded });
    }
  });
}

/** A gate's places change only when the gate starts again with another number: read again after this long. */
const PLACES_KEPT_MS = 60_000;

/** What the guard asks each gate of the server's settings, over the gate's own socket. Both answers are read-only at the gate. */
export function personGatePortsOf(settings: PreviewGateSettings): PersonGatePorts {
  const ports: Partial<Record<PreviewGateName, PersonGatePort>> = {};
  for (const gate of PREVIEW_PROVIDER_NAMES) {
    const socket = previewGateSocket(settings, gate);
    if (socket === undefined) continue;
    const at = { budget_socket: socket, scope_id: settings.scope_id };
    const remaining = createPreviewRemainingRpcPort(at);
    let kept: Readonly<{ places: number; at: number }> | null = null;
    ports[gate] = Object.freeze({ state: createPreviewGateStateRpcPort(at).state, places: async () => {
      if (kept === null || Date.now() - kept.at >= PLACES_KEPT_MS) kept = Object.freeze({ places: (await remaining.remaining()).maxConcurrentCalls, at: Date.now() });
      return kept.places;
    } });
  }
  return Object.freeze(ports);
}
