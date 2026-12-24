/**
 * THE AIs OF OTHER COMPANIES THAT CHECK IN A ONE-COMPANY DEBATE, and how the runner asks them without closing their gate.
 *
 * Such an AI stands on a gate its debate does not depend on, and that other debates do. A gate closes itself after five calls in a row
 * that never reached their company, and only the Owner opens it again. So every debate of this runner asks them through one book:
 *  - ONE SEND per check (`ProviderCallRequest.singleSend`): somebody else is always left on the list of checkers.
 *  - After a call that ended without an answer, the AI is passed over by every debate, until it answered a call that left AFTER that
 *    failure (`ReturnedAi.seenAt`): a look's, for nothing else asks it. A call its gate could not deliver passes over every AI behind that
 *    gate. In the debate whose call it was, the AI's company has dropped out until the next pickup (`WhoIsBack.droppedOut`).
 *  - Before each call the gate is read: one that is not open, that did not answer, or that already counts an undelivered call is not
 *    called. This is asked when the call is about to leave, so a check that waited for a place meets the news of that moment.
 *  - THE FIRST CHECK THROUGH A GATE GOES ALONE, the others wait, those of the same debate holding no place in its lane. Once it was
 *    answered, or has been under way for `OTHER_COMPANY_TURN_MS` without news, they no longer wait for each other to end.
 *  - NO TWO LEAVE FOR A GATE WITHIN `OTHER_COMPANY_APART_MS`, whichever debates they are of. A gate counts a failure once for the calls it
 *    had already taken in, and once more for each it takes in after counting: calls sent in one moment to a company that refuses at once are
 *    counted one by one, and a few of them close the gate. Apart, one more at most leaves while the news of the first is on its way, so a
 *    company that goes away costs its gate one failure, or two.
 * A call that is not made ends as `OTHER_COMPANY_NOT_ASKED`, which the runner reads as this AI's failure: the next on the list is asked.
 */
import { TypedDomainError } from "@debateai/kernel";
import {
  PreviewGateUnsent,
  PreviewUnbilledRefusal,
  PreviewVendorRefusedUnbilled,
  ProviderCallFailedError,
  ProviderContentUnacceptedError,
  providerCallGateUnavailable,
  providerCallGateUnsent,
  type PreviewGateState,
  type ProviderCallRequest,
  type ProviderCallResult,
  type ProviderGateway
} from "@debateai/providers";
import type { CallSubjectResolver } from "./call-lane-gateway.js";
import type { ReturnedAi, WhoIsBack } from "./returning-companies.js";

export const OTHER_COMPANY_NOT_ASKED = "OTHER_COMPANY_NOT_ASKED" as const;
/** In place of the ledger entry a call that was never made does not have. */
const NOTHING_ON_THE_LEDGER = "OTHER_COMPANY_NOT_ASKED_NOT_ON_LEDGER";
/**
 * How long a call under way holds the next one back. A company that refuses connections is known within it; a gate gives up on one that
 * does not answer at all after 15 seconds an address, and no call leaves within a second of 15, 30, 45 or 60 with this spacing.
 */
const OTHER_COMPANY_TURN_MS = 7_000;
/** The least time between two calls that leave for one gate: longer than the news of a loss usually takes to come back from the gate. */
const OTHER_COMPANY_APART_MS = 1_000;

export interface OtherCompanyCheckers {
  /** Who may be asked in this debate now, first asked first. Never waits. */
  askableNow(runId: string): readonly ReturnedAi[];
  /** The AI's own gateway, guarded: asked last, when the call is about to leave. Refuses with `OTHER_COMPANY_NOT_ASKED`. */
  guarded(runId: string, providerRef: string, provider: ProviderGateway): ProviderGateway;
  /** The gateway a check calls: while the debate's first goes alone, it waits BEFORE asking for a place among the debate's calls. */
  inTurn(runId: string, providerRef: string, provider: ProviderGateway): ProviderGateway;
}

/** How one more try is asked for (other-company-once-more.ts). */
export type OtherCompanyAsk = Readonly<{
  /** Told of a miss for which the AI's company would drop out of the debate; true: it stays in, for one more try. */
  keeps?: (error: unknown) => boolean;
  /** This is that try: the AI is asked although it is passed over, and its gate may count the one call that was missed. */
  afterOneMiss?: boolean;
}>;
export interface OtherCompanyBook extends OtherCompanyCheckers {
  guarded(runId: string, providerRef: string, provider: ProviderGateway, how?: OtherCompanyAsk): ProviderGateway;
}

/** One gate, while any check through it is wanted: whether they may leave together, and each debate's first, which the others wait for. */
interface GateTogether {
  wanted: number;
  together: boolean;
  /** Counts up at every call that leaves and every one that is lost, so what came first is known. */
  moment: number;
  lostAt: number;
  readonly firsts: Map<string, Readonly<{ over: Promise<void>; release: () => void }>>;
}

function notAsked(providerRef: string): TypedDomainError {
  return new TypedDomainError(OTHER_COMPANY_NOT_ASKED, `${providerRef} is not asked: it is passed over, or its gate takes no call now`);
}

/** An AI that nobody named: its answers on record are handed back, and nothing is sent to it. */
export function neverAsked(providerRef: string): ProviderGateway {
  return Object.freeze({ call: () => Promise.reject(notAsked(providerRef)) });
}

/** A refusal for money of the AI's own gate or price: no call left, and nothing is known of its company. */
const noMoneyLeft = (error: unknown): boolean => error instanceof TypedDomainError && error.code === "DAILY_COST_ENVELOPE_REACHED";

/**
 * A returned AI's gateway for a step done after its run: a call that is not made, or that its gate has no money for, is that AI's failure
 * like any other, so the next on the step's list of checkers is asked.
 */
export function notAskedAsFailed(provider: ProviderGateway): ProviderGateway {
  return Object.freeze({
    call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
      try {
        return await provider.call(request);
      } catch (error) {
        const notMade = noMoneyLeft(error) || (error instanceof TypedDomainError && error.code === OTHER_COMPANY_NOT_ASKED);
        throw notMade ? new ProviderCallFailedError(error, 0, "FAILED", NOTHING_ON_THE_LEDGER) : error;
      }
    }
  });
}

/** What a call that ended without a usable answer says: about every AI behind the gate, about this model, or about this call alone. */
function passesOver(error: unknown): "GATE" | "MODEL" | null {
  if (providerCallGateUnsent(error) || providerCallGateUnavailable(error)) return "GATE";
  // The debate's own money, a person's limit and our own errors say nothing of it.
  if (noMoneyLeft(error)) return "MODEL";
  if (!(error instanceof ProviderCallFailedError)) return null;
  // The gate's own places were taken: neither the AI nor its company failed.
  const cause = error.cause;
  if (cause instanceof PreviewUnbilledRefusal && !(cause instanceof PreviewVendorRefusedUnbilled) && !(cause instanceof PreviewGateUnsent)) return null;
  return "MODEL";
}

/** Whether a call's end says that its AI cannot be asked any more in this debate; the debate's own money says nothing of the kind. */
export const companyMissed = (error: unknown): boolean => passesOver(error) !== null && !noMoneyLeft(error);

/** Whether a gate may be called: on, its day open, and no call counted that never reached its company (`missed`: how many may be). */
export function gateTakesCalls(gate: string, state: PreviewGateState | null, missed = 0): boolean {
  return state !== null && state.provider === gate && state.state === "active" && state.windowOpen && state.counts.unsent_streak <= missed;
}

/** Turns by gate: a call takes one before it leaves, and holds the next one back until it ended or `OTHER_COMPANY_TURN_MS` passed. */
export function callTurns(): Readonly<{ turnMs: number; take(gate: string): Promise<() => void> }> {
  const turns = new Map<string, Promise<void>>();
  const take = async (gate: string): Promise<() => void> => {
    while (turns.has(gate)) await turns.get(gate);
    let settle = (): void => undefined;
    const turn = new Promise<void>((resolve) => { settle = resolve; });
    turns.set(gate, turn);
    const over = (): void => {
      clearTimeout(held);
      if (turns.get(gate) === turn) turns.delete(gate);
      settle();
    };
    const held = setTimeout(over, OTHER_COMPANY_TURN_MS);
    return over;
  };
  return Object.freeze({ turnMs: OTHER_COMPANY_TURN_MS, take });
}

export function createOtherCompanyCheckers(input: Readonly<{
  /** Who is back in each debate (`createReturningCompanies`), told of every answer and every failure met here. */
  back: WhoIsBack;
  subjects: CallSubjectResolver;
  /** Reads a gate (`createPreviewGateStateRpcPort(...).state`). A gate it cannot read is not called. */
  readGate: (gate: string) => Promise<PreviewGateState>;
  now?: () => number;
}>): OtherCompanyBook {
  const now = input.now ?? Date.now;
  const passedOverAt = new Map<string, number>();
  const turns = callTurns();
  const gateKey = (gate: string): string => `gate:${gate}`;
  const modelKey = (providerRef: string): string => `model:${input.subjects.subjectOf(providerRef).model}`;
  const passOver = (key: string): void => { passedOverAt.set(key, Math.max(now(), passedOverAt.get(key) ?? 0)); };
  const passedOverSince = (providerRef: string): number => {
    const { gate } = input.subjects.subjectOf(providerRef);
    return Math.max(...[modelKey(providerRef), ...(gate === null ? [] : [gateKey(gate)])].map((key) => passedOverAt.get(key) ?? Number.NEGATIVE_INFINITY));
  };
  const askableNow = (runId: string) => input.back.reachableIn(runId, passedOverSince)
    .filter((checker) => checker.seenAt > passedOverSince(checker.providerRef));

  /** The gates a call left for less than `OTHER_COMPANY_APART_MS` ago, each until that time is over. */
  const justLeft = new Map<string, Promise<void>>();
  const leftFor = (gate: string): void => {
    const over = new Promise<void>((resolve) => { setTimeout(resolve, OTHER_COMPANY_APART_MS); }).then(() => { if (justLeft.get(gate) === over) justLeft.delete(gate); });
    justLeft.set(gate, over);
  };

  const gates = new Map<string, GateTogether>();
  const leaveTogether = (one: GateTogether | undefined): void => {
    if (one === undefined) return;
    one.together = true;
    for (const first of one.firsts.values()) first.release();
    // Released for good: should they have to go alone again, the next one is a new first.
    one.firsts.clear();
  };

  const guarded = (runId: string, providerRef: string, provider: ProviderGateway, how: OtherCompanyAsk = {}): ProviderGateway => Object.freeze({
    call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
      const { gate } = input.subjects.subjectOf(providerRef);
      const assertAskable = (): void => {
        if (how.afterOneMiss !== true && !askableNow(runId).some((checker) => checker.providerRef === providerRef)) throw notAsked(providerRef);
      };
      const ask = async (): Promise<ProviderCallResult> => {
        const one = gate === null ? undefined : gates.get(gate);
        const leftAt = now();
        const left = one === undefined ? 0 : (one.moment += 1);
        const noNews = one === undefined || one.together ? undefined : setTimeout(() => { if (left > one.lostAt) leaveTogether(one); }, turns.turnMs);
        const answered = (): void => {
          input.back.answered(providerRef, leftAt);
          if (one !== undefined && left > one.lostAt) leaveTogether(one);
        };
        try {
          const result = await provider.call(Object.freeze({ ...request, singleSend: true as const }));
          answered();
          return result;
        } catch (error) {
          // A reply that cannot be used is an answer all the same: its company was reached.
          if (error instanceof ProviderContentUnacceptedError) answered();
          const about = passesOver(error);
          if (about !== null) {
            passOver(about === "GATE" && gate !== null ? gateKey(gate) : modelKey(providerRef));
            if (one !== undefined && about === "GATE") { one.lostAt = one.moment += 1; one.together = false; }
            if (companyMissed(error) && how.keeps?.(error) !== true) input.back.droppedOut(runId, providerRef);
          }
          throw error;
        } finally {
          clearTimeout(noNews);
        }
      };
      assertAskable();
      if (gate === null) return ask();
      const over = await turns.take(gate);
      try {
        do {
          await justLeft.get(gate);
          assertAskable();
          if (!gateTakesCalls(gate, await input.readGate(gate).catch(() => null), how.afterOneMiss === true ? 1 : 0)) {
            passOver(gateKey(gate));
            const one = gates.get(gate);
            if (one !== undefined) one.together = false;
            throw notAsked(providerRef);
          }
          // Another AI behind this gate may have failed while the gate was read.
          assertAskable();
          // And another call may have left meanwhile, when the reading outlasted this one's turn.
        } while (justLeft.has(gate));
        const asked = ask();
        leftFor(gate);
        if (gates.get(gate)?.together === true) over();
        return await asked;
      } finally {
        over();
      }
    }
  });
  const inTurn = (runId: string, providerRef: string, provider: ProviderGateway): ProviderGateway => Object.freeze({
    call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
      const { gate } = input.subjects.subjectOf(providerRef);
      if (gate === null) return provider.call(request);
      const one: GateTogether = gates.get(gate) ?? { wanted: 0, together: false, moment: 0, lostAt: 0, firsts: new Map() };
      gates.set(gate, one);
      one.wanted += 1;
      try {
        for (let first = one.firsts.get(runId); !one.together && first !== undefined; first = one.firsts.get(runId)) await first.over;
        if (one.together) return await provider.call(request);
        let release = (): void => undefined;
        const mine = Object.freeze({ over: new Promise<void>((resolve) => { release = resolve; }), release: () => { release(); } });
        one.firsts.set(runId, mine);
        try {
          return await provider.call(request);
        } finally {
          if (one.firsts.get(runId) === mine) one.firsts.delete(runId);
          release();
        }
      } finally {
        one.wanted -= 1;
        if (one.wanted === 0) gates.delete(gate);
      }
    }
  });
  return Object.freeze({ askableNow, guarded, inTurn });
}
