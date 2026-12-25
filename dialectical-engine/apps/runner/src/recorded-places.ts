import { TypedDomainError } from "@debateai/kernel";
import { ProviderCallFailedError, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway } from "@debateai/providers";
import { seatBaseCallSiteKey } from "@debateai/serve";
import { placeOf, type PointAsked, type ReplayBook } from "./run-replay.js";
import type { ConfiguredSeatMaker } from "./run-seats.js";
import { MAKER_SAT_OUT } from "./run-sit-out.js";

/**
 * A PLACE BELONGS TO THE AI WHOSE ANSWER IS ON RECORD THERE.
 *
 * A debate picked up again argues from the start and is handed back every answer an earlier copy of it already got, as long as the same AI is
 * asked the same thing at the same place. Who sits where used to be worked out from the AIs that are present now. With one AI away every
 * rotation moved on by one, other AIs were asked at places already answered, their words differed, and everything argued under those words
 * was asked again: a debate that had lost one AI lost nearly all of its text.
 *
 * So before a place is given to anyone, the record is asked who answered there (`keepers`, the newest answer first: a later copy's answer
 * took the place of an earlier one). That AI keeps the place, present or not. One that is away takes part as a RECORD-ONLY MEMBER: its
 * recorded answers are handed back, and a call that has none is refused at once, before any gate, with nothing reserved, spent, counted or
 * written. The place is then passed on (`passOver`) to an AI that can be asked. An AI that sits out the rest of this copy is treated the
 * same way: what it answered before stays, nothing new is asked of it.
 *
 * With every AI present the answer on record at a place is the present seat's own, so nothing is asked, or asked in another order, that was
 * not before. Only a debate argued as paths has this book (`null` on every other run, and on a first claim, which has no record): a debate
 * without paths keeps its rule, a seat for every AI that is present now.
 */
export interface RecordedPlaces {
  /** Whether the AI is away and takes part with its recorded answers alone. */
  recordOnly(providerRef: string): boolean;
  /** The AIs whose answer is on record at the call's place and was not passed over there, the newest answer first. */
  keepers(callSiteKey: string, about?: PointAsked): readonly string[];
  /** Whether an answer of the AI at a place whose name begins with one of `prefixes` is still to be handed back. */
  handsBackUnder(providerRef: string, prefixes: readonly string[]): boolean;
  /** The AI has no answer for what is asked at the place now: it is not chosen there again in this copy. */
  passOver(callSiteKey: string, providerRef: string): void;
  /** The AI of `providerRef` without a new call at a place that another AI has an answer on record for: that one keeps it (`keepers`). */
  leavingPlaces(providerRef: string, provider: ProviderGateway): ProviderGateway;
  /** The members that are away, by ref: each hands its recorded answers back and refuses every other call. */
  readonly awayMembers: ReadonlyMap<string, ConfiguredSeatMaker>;
}

/** A member of the debate's panel that is away. */
export type AwayMember = Readonly<{ providerRef: string; maker: string }>;

/** Every refusal of a call to a member that cannot be asked, made before anything was sent. */
const refusals = new WeakSet<object>();

/** A call that was refused, unsent, because its AI is away or sits out: nothing was asked, so the place may go to another AI at once. */
export function refusedUnsent(error: unknown): boolean {
  const failure = error instanceof ProviderCallFailedError ? error : (error as { cause?: unknown } | null | undefined)?.cause;
  return failure instanceof ProviderCallFailedError && (refusals.has(failure)
    || (failure.attempts === 0 && failure.cause instanceof TypedDomainError && failure.cause.code === MAKER_SAT_OUT));
}

/**
 * The gateway of an AI that is away: it refuses every call. The refusal is the one a member that sits out gives, so every caller already
 * knows it; it names a ledger row the AI does have, its last answer's.
 */
export function awayGateway(providerRef: string, ledgerEntryRef: string): ProviderGateway {
  return Object.freeze({
    call: async (): Promise<never> => {
      const refusal = new ProviderCallFailedError(
        new TypedDomainError(MAKER_SAT_OUT, `${providerRef} is away: only its recorded answers are read`), 0, "FAILED", ledgerEntryRef);
      refusals.add(refusal);
      throw refusal;
    }
  });
}

/** Thrown out of a place whose AI was refused unsent: no failure of the place, which is given to the next AI. */
export class PlacePassedOver extends Error {
  override readonly name = "PlacePassedOver";
  constructor(readonly callSiteKey: string, readonly refusal: unknown) {
    super("The AI this place was given to has no answer for it and cannot be asked");
  }
}

/** One send at a place: a refusal of an AI that cannot be asked leaves as `PlacePassedOver`, every other failure as it is. */
export async function passingOver<T>(places: RecordedPlaces | null, callSiteKey: string, send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (error) {
    throw places !== null && refusedUnsent(error) ? new PlacePassedOver(callSiteKey, error) : error;
  }
}

export function createRecordedPlaces(input: Readonly<{
  book: Pick<ReplayBook, "answeredAt" | "answeredBy">;
  /** The panel's members that are away now, in the panel's order. */
  away: readonly AwayMember[];
  /** The ledger row of the newest answer of each AI that ever answered in this debate. */
  lastAnswerRows: ReadonlyMap<string, string>;
  /** Lays the record (and whatever else every member's gateway passes) over a member that is away. */
  overRecord: (member: AwayMember, refuses: ProviderGateway) => ProviderGateway;
  /** The member as a seat holds it, over that provider. */
  seated: (member: AwayMember, provider: ProviderGateway) => ConfiguredSeatMaker;
}>): RecordedPlaces {
  const passed = new Set<string>();
  const passedKey = (place: string, providerRef: string): string => JSON.stringify([place, providerRef]);
  // One that never answered is simply not there, as today.
  const members = input.away.flatMap((member) => {
    const row = input.lastAnswerRows.get(member.providerRef);
    return row === undefined ? [] : [[member.providerRef, row, member] as const];
  });
  const awayMembers = new Map<string, ConfiguredSeatMaker>();
  const places: RecordedPlaces = Object.freeze({
    awayMembers,
    recordOnly: (providerRef: string) => awayMembers.has(providerRef),
    keepers: (callSiteKey: string, about?: PointAsked) => {
      const place = placeAsked(callSiteKey);
      return Object.freeze(input.book.answeredAt(place, about).filter((ref) => !passed.has(passedKey(place, ref))));
    },
    handsBackUnder: (providerRef: string, prefixes: readonly string[]) =>
      input.book.answeredBy((key) => prefixes.some((prefix) => key.startsWith(prefix))).includes(providerRef),
    // The keeper is another AI of the same step (its backup, asked right after this refusal) and hands its own answer back.
    leavingPlaces: (providerRef: string, provider: ProviderGateway) => Object.freeze({
      call: (request: ProviderCallRequest): Promise<ProviderCallResult> => {
        const [keeper, ...others] = places.keepers(request.callSiteKey);
        return keeper === undefined || keeper === providerRef || others.includes(providerRef) ? provider.call(request)
          : awayGateway(providerRef, input.lastAnswerRows.get(keeper) ?? "").call(request);
      }
    }),
    passOver: (callSiteKey: string, providerRef: string) => { passed.add(passedKey(placeOf(callSiteKey, providerRef), providerRef)); }
  });
  for (const [providerRef, row, member] of members) {
    const provider = input.overRecord(member, passingOn(places, providerRef, () => true, awayGateway(providerRef, row)));
    awayMembers.set(providerRef, input.seated(member, provider));
  }
  return places;
}

/** The place a call site stands at when it names no AI: a point's own site, or a point's panel (`PANEL:<site>`). */
export function placeAsked(callSiteKey: string): string {
  const site = seatBaseCallSiteKey(callSiteKey);
  return site.startsWith("PANEL:") ? placeOf(`${site}:@`, "@") : placeOf(site, "@");
}

/** Under the record: a call that failed while its AI could not be asked any more passes the AI over at that place. */
export function passingOn(places: RecordedPlaces, providerRef: string, cannotBeAsked: () => boolean, provider: ProviderGateway): ProviderGateway {
  return Object.freeze({
    call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
      try {
        return await provider.call(request);
      } catch (error) {
        if (cannotBeAsked()) places.passOver(request.callSiteKey, providerRef);
        throw error;
      }
    }
  });
}

/**
 * WHICH SEATS GRADE A POINT, by their place in the list of its possible graders. Nobody on record: today's pick (`computed`). Else the
 * graders on record, those today's pick names first and then the earliest answered, at most `cap`: a new grade would change the point's
 * number, and with it what is argued and written after it. Only a panel that was cut short (`unfinished`: its point was never saved, and
 * everyone of the debate is there) is finished as it always was, by today's pick, when that holds the recorded graders or is held by them.
 */
export function gradersInPlace(input: Readonly<{
  computed: readonly number[];
  /** The seats on record at the point that this pick may take, the earliest answer first. */
  recorded: readonly number[];
  /** Whether anybody's grade of the point is on record, whichever pick it belongs to. */
  anyOnRecord: boolean;
  unfinished: boolean;
  cap: number;
}>): readonly number[] {
  const { computed, recorded } = input;
  if (!input.anyOnRecord) return computed;
  const within = (inner: readonly number[], outer: readonly number[]): boolean => inner.every((seat) => outer.includes(seat));
  if (input.unfinished && (within(computed, recorded) || within(recorded, computed))) return computed;
  return Object.freeze([...computed.filter((seat) => recorded.includes(seat)), ...recorded.filter((seat) => !computed.includes(seat))]
    .slice(0, input.cap));
}
