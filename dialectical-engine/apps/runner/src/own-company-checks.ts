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
 *    one another's end, as long as the gate counts nothing: they leave a second apart, of all debates, or as soon as the one before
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
  providerCallGateUnsent,
  type PreviewGateState,
  type ProviderCallRequest,
  type ProviderCallResult,
  type ProviderGateway
} from "@debateai/providers";
import type { CallSubjectResolver } from "./call-lane-gateway.js";
import { callTurns, gateTakesCalls } from "./other-company-checkers.js";

const CHECK_NOT_SENT = "CHECK_NOT_SENT" as const;
/** What the halt of a check that was not sent names in place of a ledger row: there is none. */
export const CHECK_NOT_SENT_LEDGER_REF = "CHECK_NOT_SENT_NOT_ON_LEDGER" as const;
/** The minute the preview's call policy waits before a resend (PREVIEW_UNBILLED_RETRY_COOLDOWN_MS). */
const RESEND_AFTER_MS = 60_000;
/** The undelivered calls in a row that close a gate (UNSENT_HALT_STREAK in packages/providers/ops/preview_budget_authority.py). */
const GATE_CLOSES_AT = 5;
/** Checks of another model's words that may be under way one by one at a gate, of every debate: were they all lost, the writer's own model could still be asked. */
const OTHERS_WORDS_AT_ONCE = 2;
/** A gate's state answer may be this old (its server reuses one for a second), so it may not count a failure just met. */
const STATE_ANSWER_MAX_AGE_MS = 1_100;
/** How far apart the checks of an answering model leave for a gate, of every debate: the news of a loss reaches the next before it leaves. */
const LEAVES_APART_MS = 1_000;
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
  /** A call of another company's AI could not be delivered: its gate may be this company's too. */
  undelivered(providerRef: string): void;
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

/** What this runner knows of a gate before the gate's own answer shows it. */
interface GateNews {
  /**
   * The calls that could not be delivered, each at its moment; `fresh` while the gate's answer may not count one yet. An answer is heard
   * some time after it was given, so it says nothing of a loss heard while its call was under way: it clears those before the call left.
   */
  losses: { readonly at: number; fresh: boolean }[];
  /** The checks under way that left one by one; `young` for a turn's seconds. */
  readonly underWay: Set<{ young: boolean }>;
  /** A check of those that need not go alone left less than `LEAVES_APART_MS` ago and has not ended. */
  leaving: boolean;
  /** Settles at the next change of either; then there is a new one. */
  changed: Promise<void>;
  tell: () => void;
}

function notSent(providerRef: string, why = "its company could not be reached"): ProviderCallFailedError {
  return new ProviderCallFailedError(new TypedDomainError(CHECK_NOT_SENT, `${providerRef} is not asked to check: ${why}`),
    0, "FAILED", CHECK_NOT_SENT_LEDGER_REF);
}

/** The code of everything that ends because its debate was deleted. */
const DEBATE_DELETED = "PRIVATE_CONTENT_ERASED";

/** Returns while the debate still has its private content. One that cannot be read stops this check alone, as one that was not sent. */
export async function debateStillThere(stays: (() => Promise<boolean>) | undefined, providerRef: string): Promise<void> {
  const there = stays === undefined || await stays().catch(() => null);
  if (there === null) throw notSent(providerRef, "whether its debate is still there could not be read");
  if (!there) throw new TypedDomainError(DEBATE_DELETED, "Private content is no longer available");
}

export function createOwnCompanyChecks(input: Readonly<{
  subjects: CallSubjectResolver;
  /** Reads a gate (`createPreviewGateStateRpcPort(...).state`). While it cannot be read, the calls lost here since the last answer are its count. */
  readGate: (gate: string) => Promise<PreviewGateState>;
  sleep?: (milliseconds: number) => Promise<void>;
  now?: () => number;
}>): OwnCompanyChecks {
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => { setTimeout(resolve, milliseconds); }));
  const subjectOf = input.subjects.subjectOf;
  /** By model, when it last could not be reached; forgotten when it answers. Shared by every debate of the runner, as the two below are. */
  const unreachedAt = new Map<string, number>();
  const gateMissedAt = new Map<string, number>();
  /** By model, when the latest call it answered had left: a debate that missed it before that asks it again, whoever's call it was. */
  const answeredLeftAt = new Map<string, number>();
  /** Counts up at every call that leaves and every one that is lost, so what came first is known. */
  let moment = 0;
  /** By model, the one resend under way; it settles when that ended. */
  const resends = new Map<string, Promise<void>>();
  const unreached = (model: string): boolean => now() - (unreachedAt.get(model) ?? Number.NEGATIVE_INFINITY) < UNREACHED_FOR_MS;
  const newsByGate = new Map<string, GateNews>();
  const newsOf = (gate: string): GateNews => {
    const kept = newsByGate.get(gate);
    if (kept !== undefined) return kept;
    const made: GateNews = { losses: [], underWay: new Set(), leaving: false, changed: Promise.resolve(), tell: () => undefined };
    newsByGate.set(gate, made);
    expectChange(made);
    return made;
  };
  const expectChange = (news: GateNews): void => { news.changed = new Promise<void>((resolve) => { news.tell = resolve; }); };
  const tellChange = (news: GateNews): void => { const tell = news.tell; expectChange(news); tell(); };
  const missed = (gate: string | null): void => {
    if (gate === null) return;
    gateMissedAt.set(gate, now());
    const news = newsOf(gate);
    const loss = { at: moment += 1, fresh: true };
    news.losses.push(loss);
    setTimeout(() => { loss.fresh = false; tellChange(news); }, STATE_ANSWER_MAX_AGE_MS).unref();
  };
  const answeredAt = (gate: string, leftAt: number): void => {
    const news = newsOf(gate);
    news.losses = news.losses.filter((loss) => loss.at > leftAt);
    tellChange(news);
  };
  const stateOf = (gate: string): Promise<PreviewGateState | null> => input.readGate(gate).catch(() => null);
  /**
   * A place for one more check at a gate, or null when it is not to be sent. A check of the writer's own model must not be the call that
   * closes the gate; one of another model's words is sent only to an open gate that counts nothing. The one that got a place gives it back
   * when it ended. `goAlone`: it is one of those that only leave a while apart, as long as nothing is lost; once something is, it goes
   * alone as every other, and this waits for its turn. Null: it has its turn.
   */
  const placeAt = async (gate: string, goAlone: (() => Promise<void>) | null, turnMs: number, ownWords: boolean, stillThere: () => Promise<void>): Promise<(() => void) | null> => {
    let turnTaken = goAlone === null;
    const room = ownWords ? GATE_CLOSES_AT - 1 : OTHERS_WORDS_AT_ONCE;
    const news = newsOf(gate);
    for (;;) {
      await stillThere();
      const freshBefore = news.losses.filter((loss) => loss.fresh);
      const state = await stateOf(gate);
      if (state !== null && !ownWords && !gateTakesCalls(gate, state)) return null;
      const unseen = news.losses.filter((loss) => loss.fresh || freshBefore.includes(loss));
      const lost = (state === null ? news.losses.length - unseen.length : state.counts.unsent_streak) + unseen.length;
      if (!turnTaken && lost > 0) {
        await goAlone!();
        turnTaken = true;
        continue;
      }
      const young = [...news.underWay].filter((one) => one.young).length;
      // Those that went alone a moment ago may all be lost with it: together they must not close the gate either.
      if (!turnTaken && !news.leaving && young < GATE_CLOSES_AT - 1) {
        news.leaving = true;
        let gone = false;
        const over = (): void => {
          if (gone) return;
          gone = true;
          clearTimeout(apart);
          news.leaving = false;
          tellChange(news);
        };
        const apart = setTimeout(over, LEAVES_APART_MS);
        apart.unref();
        return over;
      }
      if (!turnTaken) {
        // One that ended while the gate was read has told its change already: `leaving` says so.
        await news.changed;
        continue;
      }
      const underWay = (lost > 0 ? news.underWay.size : young) + (news.leaving ? 1 : 0);
      if (lost + underWay < room) {
        const mine = { young: true };
        news.underWay.add(mine);
        const aged = setTimeout(() => { mine.young = false; tellChange(news); }, turnMs);
        aged.unref();
        return () => { clearTimeout(aged); news.underWay.delete(mine); tellChange(news); };
      }
      if (unseen.length === 0 && underWay === 0) return null;
      // One that settled while the gate was read has told its change already: the next look counts it.
      if (unseen.every((loss) => loss.fresh)) await news.changed;
    }
  };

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
      if (miss === undefined || leftAt > miss.at) missedHere.set(model, { at: moment += 1, times: (miss?.times ?? 0) + 1 });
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
        const leftAt = moment += 1;
        const mine = check === null ? undefined : firsts.get(firstsKey(model, check));
        const noNews = mine === undefined || mine.together ? undefined : setTimeout(() => { leaveTogether(mine); }, turns.turnMs);
        const answered = (): void => {
          unreachedAt.delete(model);
          answeredLeftAt.set(model, Math.max(leftAt, answeredLeftAt.get(model) ?? 0));
          if (gate !== null) answeredAt(gate, leftAt);
          if (check !== null && leftAt > (missedHere.get(model)?.at ?? 0)) missedHere.delete(model);
          leaveTogether(mine);
        };
        try {
          const result = await provider.call(request);
          answered();
          return result;
        } catch (error) {
          if (error instanceof ProviderContentUnacceptedError) answered();
          if (providerCallGateUnsent(error)) { unreachedAt.set(model, now()); lostNow(); missed(gate); goAloneAgain(model); }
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
          !out(model) && (ownWords || now() - (gateMissedAt.get(gate!) ?? Number.NEGATIVE_INFINITY) >= STATE_ANSWER_MAX_AGE_MS);
        if (!askable()) throw notSent(providerRef);
        const place = await placeAt(gate!, goAlone, turns.turnMs, ownWords, stillThere);
        if (place === null) throw notSent(providerRef);
        if (!askable()) { place(); throw notSent(providerRef); }
        const leftAt = moment += 1;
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
          const place = await placeAt(gate!, goAlone, turns.turnMs, true, stillThere);
          if (place === null) throw notSent(providerRef);
          if (!unreached(model)) return place;
          place();
          if (!resends.has(model)) throw notSent(providerRef);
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
            const again = await placeAt(gate!, null, turns.turnMs, true, stillThere);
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
        const nothingCounted = mine?.together === true && (await stateOf(gate))?.counts.unsent_streak === 0;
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
  return Object.freeze({ ofDebate, undelivered: (providerRef: string) => { missed(subjectOf(providerRef).gate); } });
}
