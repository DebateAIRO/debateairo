/**
 * HOW A ONE-COMPANY DEBATE ASKS ITS OWN COMPANY'S AIs TO CHECK, without closing that company's gate.
 *
 * That gate carries the debate itself and every other debate the company serves. It closes after five calls in a row that never
 * reached the company, and only the Owner opens it again. So a check (a point's review, or the check of an answer or of the story):
 *  - BY ANOTHER MODEL than the writer's is not sent while the gate counts an undelivered call or is not open.
 *  - BY A MODEL SOMEBODY STILL STANDS BEHIND, the writer's own included, is sent once when it cannot be delivered
 *    (`ProviderCallRequest.undeliveredOnce`). After an undelivered check the debate does not ask that model for another until the model
 *    answered a call: the next on the list checks, at last the writer's own model. A model that then misses a check again, with no check
 *    answered in between, answers other calls only: it is asked for no more checks in that debate.
 *  - BY THE LAST ONE LEFT, which nobody stands behind, keeps its one resend after a minute. The checks that fail in the same minute, in
 *    every debate, wait for that ONE resend. When it is not delivered either, that model is asked for no check until it answered a call.
 *  - is not sent, first or again, when the gate counts so many that this one could close it. The gate's own answer may be a second old, so
 *    the undelivered calls it cannot show yet and the checks under way at that gate, of every debate here, are counted with it. While they
 *    make too many, the check waits until they are settled and looks again. When the gate cannot be read, what was lost here is the count.
 *  - BY A MODEL THAT HAS NOT YET ANSWERED one goes first, alone; the debate's others of that model and kind wait, holding no place among
 *    the debate's calls. Once it answered, or has been under way for a turn's seconds (`callTurns`) without news, they need not wait for
 *    one another's end, as long as the gate counts nothing: they leave a quarter of a second apart, of all debates, or as soon as the one before
 *    ended. The gate counts calls that were under way together as one failure, but a call refused within a millisecond is counted before
 *    the gate takes the next one in: leaving at once, each would count. After a loss the next goes alone again.
 *    One that has to go alone leaves one by one with the debate's other models too (`callTurns`).
 * Nothing changes for the debate's other calls: they only tell the book which model answered, and which could not be reached.
 * A check that is not sent ends as this AI's failure (`CHECK_NOT_SENT`): the next on the list is asked.
 */
import { TypedDomainError } from "@debateai/kernel";
import {
  ProviderCallFailedError,
  ProviderContentUnacceptedError,
  GATE_COUNT,
  providerCallGateUnsent,
  type PreviewGateState,
  type ProviderCallRequest,
  type ProviderCallResult,
  type ProviderGateway
} from "@debateai/providers";
import type { CallSubjectResolver } from "./call-lane-gateway.js";
import { createGateBook, type GateBook } from "./gate-book.js";
import { callTurns } from "./other-company-checkers.js";

const CHECK_NOT_SENT = "CHECK_NOT_SENT" as const;
/** What the halt of a check that was not sent names in place of a ledger row: there is none. */
export const CHECK_NOT_SENT_LEDGER_REF = "CHECK_NOT_SENT_NOT_ON_LEDGER" as const;
/** The minute the preview's call policy waits before a resend (PREVIEW_UNBILLED_RETRY_COOLDOWN_MS). */
const RESEND_AFTER_MS = 60_000;
/** How long a model that could not be reached is left out of the checks when nothing of it answers in between. */
const UNREACHED_FOR_MS = 600_000;

/** A call that checks somebody's words. */
export interface OwnCheck {
  /** The AI whose words it checks. */
  readonly writerRef: string;
  /** The writer's own model is asked last and nobody after it, whoever was not sent before it: the answers and the story. */
  readonly writerIsLast: boolean;
  /** Everybody was passed over for it and it is offered to them once more: nobody stands behind the one asked now, whoever that is. */
  readonly lastOffer?: true;
}

/** One debate's checks by its own company. */
export interface CompanyChecksOfDebate {
  /** Whether another model than the writer's would not be sent this check while somebody else is left, as far as is known now. Never waits. */
  passedOver(providerRef: string, writerRef: string): boolean;
  /** The AI's own gateway, guarded: asked last, when the call is about to leave. */
  guarded(providerRef: string, provider: ProviderGateway): ProviderGateway;
  /** The gateway a check calls: while another goes first alone, it waits BEFORE asking for a place among the debate's calls. */
  inTurn(providerRef: string, provider: ProviderGateway): ProviderGateway;
}

export interface OwnCompanyChecks {
  /**
   * `checkOf`: what this call checks, or null for a call that is no check. `stays`: whether the debate still has its private content, asked
   * before a check reads its gate's count and again after every wait: once it was deleted no check of it is sent or waits any longer.
   */
  ofDebate(checkOf: (request: ProviderCallRequest) => OwnCheck | null, stays?: () => Promise<boolean>): CompanyChecksOfDebate;
  /** A call of another company's AI could not be delivered, by this failure: its gate may be this company's too. */
  undelivered(providerRef: string, failure?: unknown): void;
}

/** A failure after which this AI is not asked for the same check again: its call was not delivered, or was not sent. */
export function checkNotDelivered(error: ProviderCallFailedError): boolean {
  return providerCallGateUnsent(error) || (error.cause instanceof TypedDomainError && error.cause.code === CHECK_NOT_SENT);
}

/** One kind of check by one model in a debate, while any of them is wanted: whether they may leave together, and the one that goes first. */
interface FirstAlone {
  wanted: number;
  together: boolean;
  /** The one that goes first, while the others wait for it: settles when it ended, or when they need not wait any longer. */
  first: Promise<void> | null;
  release: () => void;
}

/** A check that ends unsent, as this AI's failure: `why`, for the logs. */
export function checkNotSent(providerRef: string, why = "its company could not be reached"): ProviderCallFailedError {
  return new ProviderCallFailedError(new TypedDomainError(CHECK_NOT_SENT, `${providerRef} is not asked to check: ${why}`),
    0, "FAILED", CHECK_NOT_SENT_LEDGER_REF);
}

/** The code of everything that ends because its debate was deleted. */
export const DEBATE_DELETED = "PRIVATE_CONTENT_ERASED";

/** Returns while the debate still has its private content. One that cannot be read stops this check alone, as one that was not sent. */
export async function debateStillThere(stays: (() => Promise<boolean>) | undefined, providerRef: string): Promise<void> {
  const there = stays === undefined || await stays().catch(() => null);
  if (there === null) throw checkNotSent(providerRef, "whether its debate is still there could not be read");
  if (!there) throw new TypedDomainError(DEBATE_DELETED, "Private content is no longer available");
}

export function createOwnCompanyChecks(input: Readonly<{
  subjects: CallSubjectResolver;
  sleep?: (milliseconds: number) => Promise<void>;
  now?: () => number;
} & (
  /** The runner's count of each gate, shared with every other rule that holds a check back. */
  | { book: GateBook }
  /** Reads a gate (`createPreviewGateStateRpcPort(...).state`), for a count of its own. */
  | { readGate: (gate: string) => Promise<PreviewGateState> }
)>): OwnCompanyChecks {
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => { setTimeout(resolve, milliseconds); }));
  const subjectOf = input.subjects.subjectOf;
  const book = "book" in input ? input.book : createGateBook({ readGate: input.readGate, now });
  /** By model, when it last could not be reached; forgotten when it answers. Shared by every debate of the runner, as the one below is. */
  const unreachedAt = new Map<string, number>();
  /** By model, when the latest call it answered had left: a debate that missed it before that asks it again, whoever's call it was. */
  const answeredLeftAt = new Map<string, number>();
  /** By model, the one resend under way; it settles when that ended. */
  const resends = new Map<string, Promise<void>>();
  const unreached = (model: string): boolean => now() - (unreachedAt.get(model) ?? Number.NEGATIVE_INFINITY) < UNREACHED_FOR_MS;

  const ofDebate = (checkOf: (request: ProviderCallRequest) => OwnCheck | null, stays?: () => Promise<boolean>): CompanyChecksOfDebate => {
    const turns = callTurns();
    /** The debate's own models, and those a check could not be delivered to while somebody else was left: since when, and how often. */
    const models = new Set<string>();
    const missedHere = new Map<string, Readonly<{ at: number; times: number }>>();
    const out = (model: string): boolean => {
      const miss = missedHere.get(model);
      return unreached(model) || (miss !== undefined && (miss.times > 1 || (answeredLeftAt.get(model) ?? 0) < miss.at));
    };
    const missedCheck = (model: string, leftAt: number): void => {
      const miss = missedHere.get(model);
      if (miss === undefined || leftAt > miss.at) missedHere.set(model, { at: book.tick(), times: (miss?.times ?? 0) + 1 });
    };
    const firsts = new Map<string, FirstAlone>();
    const firstsKey = (model: string, check: OwnCheck): string => `${check.writerIsLast ? "answer" : "point"}:${model}`;
    const leaveTogether = (one: FirstAlone | undefined): void => {
      if (one === undefined) return;
      one.together = true;
      one.first = null;
      one.release();
    };
    const goAloneAgain = (model: string): void => {
      for (const [key, one] of firsts) if (key.endsWith(`:${model}`)) one.together = false;
    };
    const passedOver = (providerRef: string, writerRef: string): boolean => {
      const { model } = subjectOf(providerRef);
      const writersModel = subjectOf(writerRef).model;
      return model !== writersModel && !out(writersModel) && out(model);
    };
    const guarded = (providerRef: string, provider: ProviderGateway): ProviderGateway => {
      const { model, gate } = subjectOf(providerRef);
      models.add(model);
      const stillThere = (): Promise<void> => debateStillThere(stays, providerRef);
      const send = async (request: ProviderCallRequest, check: OwnCheck | null, lostNow: () => void = () => undefined): Promise<ProviderCallResult> => {
        const leftAt = book.tick();
        const mine = check === null ? undefined : firsts.get(firstsKey(model, check));
        const noNews = mine === undefined || mine.together ? undefined : setTimeout(() => { leaveTogether(mine); }, turns.turnMs);
        const answered = (): void => {
          unreachedAt.delete(model);
          answeredLeftAt.set(model, Math.max(leftAt, answeredLeftAt.get(model) ?? 0));
          if (gate !== null) book.answered(gate, leftAt);
          if (check !== null && leftAt > (missedHere.get(model)?.at ?? 0)) missedHere.delete(model);
          leaveTogether(mine);
        };
        try {
          const result = await provider.call(request);
          answered();
          return result;
        } catch (error) {
          if (error instanceof ProviderContentUnacceptedError) answered();
          if (providerCallGateUnsent(error)) { unreachedAt.set(model, now()); lostNow(); book.lost(gate, error); goAloneAgain(model); }
          throw error;
        } finally {
          clearTimeout(noNews);
        }
      };
      /** Sends a check that has a place at the gate, and gives the place back when it ended. */
      const sendIn = async (place: () => void, request: ProviderCallRequest, check: OwnCheck, lostNow?: () => void): Promise<ProviderCallResult> => {
        try {
          return await send(request, check, lostNow);
        } finally {
          place();
        }
      };
      const withSomebodyBehind = async (request: ProviderCallRequest, check: OwnCheck, ownWords: boolean, goAlone: (() => Promise<void>) | null): Promise<ProviderCallResult> => {
        const askable = (): boolean =>
          !out(model) && (ownWords || now() - book.lostAt(gate!) >= GATE_COUNT.settlesMs);
        if (!askable()) throw checkNotSent(providerRef);
        const place = await book.placeAt(gate!, goAlone, turns.turnMs, ownWords, stillThere);
        if (place === null) throw checkNotSent(providerRef);
        if (!askable()) { place(); throw checkNotSent(providerRef); }
        const leftAt = book.tick();
        try {
          return await sendIn(place, request, check);
        } catch (error) {
          if (providerCallGateUnsent(error)) missedCheck(model, leftAt);
          throw error;
        }
      };
      /** The place of a check nobody stands behind. The minute of a resend under way is waited for, also when that loss came while this one waited. */
      const placeOfTheLast = async (goAlone: (() => Promise<void>) | null): Promise<() => void> => {
        for (;;) {
          await resends.get(model);
          const place = await book.placeAt(gate!, goAlone, turns.turnMs, true, stillThere);
          if (place === null) throw checkNotSent(providerRef);
          if (!unreached(model)) return place;
          place();
          if (!resends.has(model)) throw checkNotSent(providerRef);
        }
      };
      const byTheLastLeft = async (request: ProviderCallRequest, check: OwnCheck, goAlone: (() => Promise<void>) | null): Promise<ProviderCallResult> => {
        const place = await placeOfTheLast(goAlone);
        /** This check's loss is the one that is sent again; from that moment on every other waits for it. */
        let ended: (() => void) | null = null;
        const lostNow = (): void => {
          if (!resends.has(model)) resends.set(model, new Promise<void>((resolve) => { ended = resolve; }));
        };
        return sendIn(place, request, check, lostNow).catch(async (error: unknown) => {
          if (!providerCallGateUnsent(error)) throw error;
          const sendAgain = async (): Promise<ProviderCallResult> => {
            const again = await book.placeAt(gate!, null, turns.turnMs, true, stillThere);
            if (again === null) throw error;
            return sendIn(again, request, check);
          };
          if (ended === null) {
            await resends.get(model);
            if (unreached(model)) throw error;
            return sendAgain();
          }
          try {
            await sleep(RESEND_AFTER_MS);
            return await sendAgain();
          } catch (again) {
            // Deleted meanwhile, so nobody tried again: those of other debates that waited for this may.
            if (again instanceof TypedDomainError && again.code === DEBATE_DELETED) unreachedAt.delete(model);
            throw again;
          } finally {
            resends.delete(model);
            ended();
          }
        });
      };
      return Object.freeze({ call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
        const check = checkOf(request);
        if (check === null || gate === null) return send(request, null);
        await stillThere();
        const mine = firsts.get(firstsKey(model, check));
        const nothingCounted = mine?.together === true && (await book.stateOf(gate))?.counts.unsent_streak === 0;
        const together = nothingCounted && mine?.together === true;
        let over = (): void => undefined;
        const goAlone = async (): Promise<void> => { over = await turns.take(gate); };
        if (!together) await goAlone();
        const once = Object.freeze({ ...request, undeliveredOnce: true as const });
        try {
          const writersModel = subjectOf(check.writerRef).model;
          const ownWords = model === writersModel;
          const last = check.lastOffer === true || (ownWords ? check.writerIsLast || ![...models].some((other) => other !== model && !out(other)) : out(writersModel));
          return await (last ? byTheLastLeft(once, check, together ? goAlone : null) : withSomebodyBehind(once, check, ownWords, together ? goAlone : null));
        } finally {
          over();
        }
      } });
    };
    const inTurn = (providerRef: string, provider: ProviderGateway): ProviderGateway => Object.freeze({
      call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
        const { model, gate } = subjectOf(providerRef);
        const check = checkOf(request);
        if (gate === null || check === null) return provider.call(request);
        const key = firstsKey(model, check);
        const mine: FirstAlone = firsts.get(key) ?? { wanted: 0, together: false, first: null, release: () => undefined };
        firsts.set(key, mine);
        mine.wanted += 1;
        try {
          while (!mine.together && mine.first !== null) await mine.first;
          if (mine.together || mine.first !== null) return await provider.call(request);
          let release = (): void => undefined;
          const first = new Promise<void>((resolve) => { release = resolve; });
          mine.first = first;
          mine.release = release;
          try {
            return await provider.call(request);
          } finally {
            if (mine.first === first) mine.first = null;
            release();
          }
        } finally {
          mine.wanted -= 1;
          if (mine.wanted === 0) firsts.delete(key);
        }
      }
    });
    return Object.freeze({ passedOver, guarded, inTurn });
  };
  return Object.freeze({ ofDebate, undelivered: (providerRef: string, failure?: unknown) => { book.lost(subjectOf(providerRef).gate, failure); } });
}
