/**
 * THE AIs OF OTHER COMPANIES THAT CHECK IN A ONE-COMPANY DEBATE, and how the runner asks them without closing their gate.
 *
 * Such an AI stands on a gate its debate does not depend on, and that other debates do. A gate closes itself after five calls in a row
 * that never reached their company, and only the Owner opens it again. So every debate of this runner asks them through one book:
 *  - ONE SEND per check (`ProviderCallRequest.singleSend`): somebody else is always left on the list of checkers.
 *  - After a call that ended without an answer, the AI is passed over by every debate, until it is named again on a look made AFTER that
 *    failure (`NamedChecker.seenAt`). A call its gate could not deliver passes over every AI behind that gate.
 *  - Before each call the gate is read: one that is not open, that did not answer, or that already counts an undelivered call is not
 *    called. This is asked when the call is about to leave, so a check that waited for a place meets the news of that moment.
 *  - NOBODY WAITS FOR A COMPANY THAT IS AWAY. Such an AI is passed over at once, and the debate's own company checks the point when no other
 *    company's AI is left: whether the company is back is known only by a call, and one more lost there would cost debates that need that gate.
 *    A check waits only for its turn behind a call under way.
 *  - CALLS LEAVE FOR A GATE ONE BY ONE: the next when the one before ended, or has been under way for `OTHER_COMPANY_TURN_MS`. A gate
 *    counts calls that were under way together as one failure, but a call that leaves after a failure was counted as another; so the
 *    news of a failure always arrives before the next call leaves. The others wait for their turn holding no place in the lane.
 * A call that is not made ends as `OTHER_COMPANY_NOT_ASKED`, which the runner reads as this AI's failure: the next on the list is asked.
 */
import { TypedDomainError } from "@debateai/kernel";
import {
  PreviewGateUnsent,
  PreviewUnbilledRefusal,
  PreviewVendorRefusedUnbilled,
  ProviderCallFailedError,
  providerCallGateUnavailable,
  providerCallGateUnsent,
  type PreviewGateState,
  type ProviderCallRequest,
  type ProviderCallResult,
  type ProviderGateway
} from "@debateai/providers";
import type { CallSubjectResolver } from "./call-lane-gateway.js";
import type { CheckerOfACompany } from "./shape-seats.js";

export const OTHER_COMPANY_NOT_ASKED = "OTHER_COMPANY_NOT_ASKED" as const;
/**
 * How long a call under way holds the next one back. A company that refuses connections is known within it; a gate gives up on one that
 * does not answer at all after 15 seconds an address, and no call leaves within a second of 15, 30, 45 or 60 with this spacing.
 */
const OTHER_COMPANY_TURN_MS = 7_000;

/** An AI of another company that can be asked, and when it was last seen answering (milliseconds since 1970). */
export type NamedChecker = CheckerOfACompany & Readonly<{ seenAt: number }>;

export interface OtherCompanyCheckers {
  /** Who may be asked in this debate now, first asked first. Never waits. */
  askableNow(runId: string): readonly NamedChecker[];
  /** The AI's own gateway, guarded: asked last, when the call is about to leave. Refuses with `OTHER_COMPANY_NOT_ASKED`. */
  guarded(runId: string, providerRef: string, provider: ProviderGateway): ProviderGateway;
  /** The gateway a check calls: it waits for its gate's turn BEFORE asking for a place among the debate's calls. */
  inTurn(providerRef: string, provider: ProviderGateway): ProviderGateway;
}

function notAsked(providerRef: string): TypedDomainError {
  return new TypedDomainError(OTHER_COMPANY_NOT_ASKED, `${providerRef} is not asked: it is passed over, or its gate takes no call now`);
}

/** An AI that nobody named: its answers on record are handed back, and nothing is sent to it. */
export function neverAsked(providerRef: string): ProviderGateway {
  return Object.freeze({ call: () => Promise.reject(notAsked(providerRef)) });
}

/** What a call that ended without a usable answer says: about every AI behind the gate, about this model, or about this call alone. */
function passesOver(error: unknown): "GATE" | "MODEL" | null {
  if (providerCallGateUnsent(error) || providerCallGateUnavailable(error)) return "GATE";
  // Its gate or its price has no money left for the day; the debate's own money, a person's limit and our own errors say nothing of it.
  if (error instanceof TypedDomainError && error.code === "DAILY_COST_ENVELOPE_REACHED") return "MODEL";
  if (!(error instanceof ProviderCallFailedError)) return null;
  // The gate's own places were taken: neither the AI nor its company failed.
  const cause = error.cause;
  if (cause instanceof PreviewUnbilledRefusal && !(cause instanceof PreviewVendorRefusedUnbilled) && !(cause instanceof PreviewGateUnsent)) return null;
  return "MODEL";
}

/** Whether a gate may be called: on, its day open, and no call counted that never reached its company. */
export function gateTakesCalls(gate: string, state: PreviewGateState | null): boolean {
  return state !== null && state.provider === gate && state.state === "active" && state.windowOpen && state.counts.unsent_streak === 0;
}

/** Turns by gate: a call takes one before it leaves, and holds the next one back until it ended or `OTHER_COMPANY_TURN_MS` passed. */
export function callTurns(): Readonly<{ turnMs: number; free(gate: string): Promise<void>; take(gate: string): Promise<() => void> }> {
  const turns = new Map<string, Promise<void>>();
  const free = async (gate: string): Promise<void> => { while (turns.has(gate)) await turns.get(gate); };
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
  return Object.freeze({ turnMs: OTHER_COMPANY_TURN_MS, free, take });
}

export function createOtherCompanyCheckers(input: Readonly<{
  /** The AIs of other companies that answered a look, for this debate, first asked first; it must not wait. */
  named: (runId: string) => readonly NamedChecker[];
  subjects: CallSubjectResolver;
  /** Reads a gate (`createPreviewGateStateRpcPort(...).state`). A gate it cannot read is not called. */
  readGate: (gate: string) => Promise<PreviewGateState>;
  now?: () => number;
}>): OtherCompanyCheckers {
  const now = input.now ?? Date.now;
  const passedOverAt = new Map<string, number>();
  const turns = callTurns();
  const gateKey = (gate: string): string => `gate:${gate}`;
  const modelKey = (providerRef: string): string => `model:${input.subjects.subjectOf(providerRef).model}`;
  const passOver = (key: string): void => { passedOverAt.set(key, Math.max(now(), passedOverAt.get(key) ?? 0)); };
  const mayBeAsked = (checker: NamedChecker): boolean => {
    const { gate } = input.subjects.subjectOf(checker.providerRef);
    return [modelKey(checker.providerRef), ...(gate === null ? [] : [gateKey(gate)])]
      .every((key) => checker.seenAt > (passedOverAt.get(key) ?? Number.NEGATIVE_INFINITY));
  };
  const askableNow = (runId: string) => input.named(runId).filter(mayBeAsked);

  const guarded = (runId: string, providerRef: string, provider: ProviderGateway): ProviderGateway => Object.freeze({
    call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
      const { gate } = input.subjects.subjectOf(providerRef);
      const assertAskable = (): void => {
        if (!askableNow(runId).some((checker) => checker.providerRef === providerRef)) throw notAsked(providerRef);
      };
      const ask = async (): Promise<ProviderCallResult> => {
        try {
          return await provider.call(Object.freeze({ ...request, singleSend: true as const }));
        } catch (error) {
          const about = passesOver(error);
          if (about !== null) passOver(about === "GATE" && gate !== null ? gateKey(gate) : modelKey(providerRef));
          throw error;
        }
      };
      assertAskable();
      if (gate === null) return ask();
      const over = await turns.take(gate);
      try {
        assertAskable();
        if (!gateTakesCalls(gate, await input.readGate(gate).catch(() => null))) {
          passOver(gateKey(gate));
          throw notAsked(providerRef);
        }
        // Another AI behind this gate may have failed while the gate was read.
        assertAskable();
        return await ask();
      } finally {
        over();
      }
    }
  });
  const inTurn = (providerRef: string, provider: ProviderGateway): ProviderGateway => Object.freeze({
    call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
      const { gate } = input.subjects.subjectOf(providerRef);
      if (gate !== null) await turns.free(gate);
      return provider.call(request);
    }
  });
  return Object.freeze({ askableNow, guarded, inTurn });
}
