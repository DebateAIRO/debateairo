import { TypedDomainError, backupCheckerCallSiteKey, firstCheckerKeyOfBackup } from "@debateai/kernel";
import { ProviderCallFailedError, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway } from "@debateai/providers";
import { seatBaseCallSiteKey } from "@debateai/serve";
import { PATH_OUTCOME_CALL_SITE_PREFIX, type RevisionStandIns, type StoryCheckerBackups } from "@debateai/story";
import { checkedSitesOf, placeOf, replayHolds, type PointAsked, type ReplayBook } from "./run-replay.js";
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
  /**
   * The AI of `providerRef` without a new call at a place that another AI has an answer on record for: that one keeps it (`keepers`). Its own
   * answer comes back from the step's other seat (`askedInItsSeat`).
   */
  leavingPlaces(providerRef: string, provider: ProviderGateway): ProviderGateway;
  /**
   * An answer's calls (`book`: its own record), without a new one at a step that a stand-in answered, under its own key, for what is asked
   * now: the usual AI of the step, away or silent then, is refused unsent, and the stand-in, asked next, hands its answer back. Where the
   * stand-in is itself in the usual seat now, its answer comes back there (`askedInItsSeat`). So too a correction and a check that a stand-in
   * gave in the backup writer's rounds (`standInKeysElsewhere`).
   */
  leavingAnswers(book: SeatBook, provider: ProviderGateway): ProviderGateway;
  /** The members that are away, by ref: each hands its recorded answers back and refuses every other call. */
  readonly awayMembers: ReadonlyMap<string, ConfiguredSeatMaker>;
}

/**
 * Whether a run's places stay with who filled them: a debate argued as paths, not seated by a scorecard, that an earlier copy got an answer
 * for (`pending`: how many answers are still to be handed back). Every other run is seated by the AIs that are present now.
 */
export const placesStayIn = (run: Readonly<{ arguedAsPaths: boolean; seatedByScorecard: boolean; pending: number }>): boolean =>
  run.arguedAsPaths && !run.seatedByScorecard && run.pending > 0;

const ANSWER_WRITER_KEY = /^COMPOSER:SYNTHESIZER:(?:INITIAL|RETRY):(\d+)$/u;
/**
 * The key a stand-in answers this step of an answer at, or null: a check's is the backup checker's; a first draft's is two rounds on, in
 * each four (the main answer's, and every turn of a thing asked for). A path's stand-in writer has no key of its own.
 */
export function standInKeyOf(callSiteKey: string): string | null {
  const round = Number(ANSWER_WRITER_KEY.exec(callSiteKey)?.[1] ?? 0);
  if (round % 4 === 1) return `COMPOSER:SYNTHESIZER:RETRY:${String(round + 2)}`;
  const checks = callSiteKey.startsWith("POST_COMPOSE_R9:EVALUATOR:") || callSiteKey.startsWith(`${PATH_OUTCOME_CALL_SITE_PREFIX}CHECKER:`);
  return checks && firstCheckerKeyOfBackup(callSiteKey) === null ? backupCheckerCallSiteKey(callSiteKey) : null;
}

const ANSWER_CHECK_KEY = /^POST_COMPOSE_R9:EVALUATOR:(\d+)$/u;
const WEB_SEAT_KEY = /^(WEB:(?:plan(?::\d+)?|read-top:\d+:[23]))(:seat:runnerUp)?$/u;
/**
 * The other keys one step is asked at, its usual seat's and its stand-in's: a check's with and without the backup checker's ending, a web
 * plan's and a second or third web reader's with and without the runner-up's; and an answer's round and the same round of its backup writer,
 * two rounds on in each four. None for a step whose stand-in has the usual AI's own key.
 */
export function otherSeatKeysOf(callSiteKey: string): readonly string[] {
  const web = WEB_SEAT_KEY.exec(callSiteKey);
  if (web !== null) return [web[2] === undefined ? `${web[1]!}:seat:runnerUp` : web[1]!];
  const partner = (round: number): number => (round - 1) % 4 < 2 ? round + 2 : round - 2;
  const wrote = ANSWER_WRITER_KEY.exec(callSiteKey);
  if (wrote !== null) {
    const round = partner(Number(wrote[1]));
    return [`COMPOSER:SYNTHESIZER:${round === 1 ? "INITIAL" : "RETRY"}:${String(round)}`];
  }
  const first = firstCheckerKeyOfBackup(callSiteKey) ?? callSiteKey;
  const checked = ANSWER_CHECK_KEY.exec(first);
  if (checked === null && !first.startsWith(`${PATH_OUTCOME_CALL_SITE_PREFIX}CHECKER:`)) return [];
  const rounds = checked === null ? [first] : [first, `POST_COMPOSE_R9:EVALUATOR:${String(partner(Number(checked[1])))}`];
  return rounds.flatMap((key) => [key, backupCheckerCallSiteKey(key)]).filter((key) => key !== callSiteKey);
}

/**
 * Where else a stand-in may have answered this step of an answer: a correction's in the backup writer's rounds, and a check's by a backup
 * checker there or here. Who answered at one of these keys is asked next when the AI of this one is not.
 */
function standInKeysElsewhere(callSiteKey: string): readonly string[] {
  if (Number(ANSWER_WRITER_KEY.exec(callSiteKey)?.[1] ?? 0) % 4 === 2) return otherSeatKeysOf(callSiteKey);
  const usual = standInKeyOf(callSiteKey);
  return ANSWER_CHECK_KEY.test(callSiteKey) ? otherSeatKeysOf(callSiteKey).filter((key) => key !== usual && firstCheckerKeyOfBackup(key) !== null) : [];
}

/** The sites of the draft that a step of an answer judges or corrects; none for a first draft and for a step that has none. */
function draftSitesOf(callSiteKey: string): readonly string[] {
  const round = Number(ANSWER_WRITER_KEY.exec(callSiteKey)?.[1] ?? 0);
  return round > 0 && round % 2 === 0 ? [`COMPOSER:SYNTHESIZER:INITIAL:${String(round - 1)}`, `COMPOSER:SYNTHESIZER:RETRY:${String(round - 1)}`]
    : checkedSitesOf(callSiteKey);
}

/** What a step's seats are read from: the answers on record, and what became of them in this copy. */
type SeatBook = Pick<ReplayBook, "answeredBy" | "holds" | "gone">;

/**
 * Whether the answer that the AI of `asked` gave at `key`, another seat's of the same step, answers `asked`: one to these very words always;
 * one that stands under another release's wording, as it would at the call's own key, unless it was about another draft. A check or a
 * correction of the backup writer's rounds (or the reverse) is about the draft asked about now only where this copy was handed that draft
 * from those rounds.
 */
function answersFrom(book: Pick<ReplayBook, "holds" | "gone">, asked: ProviderCallRequest, key: string): boolean {
  const there = { ...asked, callSiteKey: key };
  if (replayHolds(book, there, true)) return true;
  const [here, judged] = [draftSitesOf(asked.callSiteKey), draftSitesOf(key)];
  return (judged.every((site) => here.includes(site)) || (book.gone(judged) && !book.gone(here))) && replayHolds(book, there);
}

/**
 * The request as it is on record: an AI that answered a step in another's place, and now sits in the usual seat there (or the reverse), is
 * asked under the key it answered at, so that its answer is handed back and not asked for again. Only its own answer (`answersFrom`), one to
 * these very words first; an answer at the request's own key comes before both.
 */
function askedInItsSeat(book: Pick<ReplayBook, "holds" | "gone">, request: ProviderCallRequest): ProviderCallRequest {
  if (replayHolds(book, request)) return request;
  const others = otherSeatKeysOf(request.callSiteKey);
  const key = others.find((other) => replayHolds(book, { ...request, callSiteKey: other }, true)) ?? others.find((other) => answersFrom(book, request, other));
  return key === undefined ? request : Object.freeze({ ...request, callSiteKey: key });
}

/** Whether the AI's own answer to this request is on record, in this seat or in another one it had there. */
export const heldInAnySeat = (book: Pick<ReplayBook, "holds" | "gone">, request: ProviderCallRequest): boolean => replayHolds(book, askedInItsSeat(book, request));

/** A member of the debate's panel that is away. */
export type AwayMember = Readonly<{ providerRef: string; maker: string }>;

/** A call that was refused, unsent, because its AI is away or sits out: nothing was asked, so the place may go to another AI at once. */
export function refusedUnsent(error: unknown): boolean {
  const failure = error instanceof ProviderCallFailedError ? error : (error as { cause?: unknown } | null | undefined)?.cause;
  return failure instanceof ProviderCallFailedError && failure.attempts === 0 && failure.cause instanceof TypedDomainError
    && failure.cause.code === MAKER_SAT_OUT;
}

/**
 * The gateway of an AI that is away: it refuses every call. The refusal is the one a member that sits out gives, so every caller already
 * knows it; it names a ledger row the AI does have, its last answer's.
 */
export function awayGateway(providerRef: string, ledgerEntryRef: string): ProviderGateway {
  return Object.freeze({
    call: async (): Promise<never> => {
      throw new ProviderCallFailedError(
        new TypedDomainError(MAKER_SAT_OUT, `${providerRef} is away: only its recorded answers are read`), 0, "FAILED", ledgerEntryRef);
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
  book: Pick<ReplayBook, "answeredAt" | "answeredBy" | "holds" | "gone">;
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
      call: (asked: ProviderCallRequest): Promise<ProviderCallResult> => {
        const request = askedInItsSeat(input.book, asked);
        if (request !== asked) return provider.call(request);
        const [keeper, ...others] = places.keepers(request.callSiteKey);
        return keeper === undefined || keeper === providerRef || others.includes(providerRef) ? provider.call(request)
          : awayGateway(providerRef, input.lastAnswerRows.get(keeper) ?? "").call(request);
      }
    }),
    leavingAnswers: (book: SeatBook, provider: ProviderGateway) => Object.freeze({
      call: async (asked: ProviderCallRequest): Promise<ProviderCallResult> => {
        const request = askedInItsSeat(book, asked);
        if (request !== asked) return provider.call(request);
        const usual = standInKeyOf(request.callSiteKey);
        const answeredThere = (key: string): string | undefined => book.answeredBy((recorded) => recorded === key)
          .find((providerRef) => providerRef !== request.providerRef && answersFrom(book, { ...request, providerRef }, key));
        const standIn = replayHolds(book, request) ? undefined
          : [...usual === null ? [] : [usual], ...standInKeysElsewhere(request.callSiteKey)].flatMap((key) => answeredThere(key) ?? [])[0];
        return standIn === undefined ? provider.call(request)
          : awayGateway(request.providerRef, input.lastAnswerRows.get(request.providerRef) ?? input.lastAnswerRows.get(standIn) ?? "").call(request);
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

/**
 * Who keeps the place of a call: the seat, among `seats`, of the AI whose answer is on record there, the newest answer first, if `allowed`
 * lets it sit there. Null: nobody does, and the place goes to a seat that can be asked, as it always did.
 */
export function seatOnRecordOf<M extends Readonly<{ providerRef: string; maker: string }>, S extends Readonly<{ main: M }>>(
  places: Pick<RecordedPlaces, "keepers"> | null, callSiteKey: string, seats: readonly S[], about?: PointAsked, allowed: (member: M) => boolean = () => true): S | null {
  for (const ref of places?.keepers(callSiteKey, about) ?? []) {
    const seat = seats.find((one) => one.main.providerRef === ref && allowed(one.main));
    if (seat !== undefined) return seat;
  }
  return null;
}

/** The place, among `seats`, of the AI that wrote this reply for these very words of its parent. Its company is another than the parent's, as every writer's. */
export function writerOnRecordOf<S extends Readonly<{ main: Readonly<{ providerRef: string; maker: string }> }>>(places: Pick<RecordedPlaces, "keepers"> | null,
  reply: Readonly<{ callSiteKey: string; seats: readonly S[]; parentReply: string; parentMaker: string | undefined; oneCompany: boolean }>): number | null {
  const kept = seatOnRecordOf(places, reply.callSiteKey, reply.seats, { reply: reply.parentReply },
    (member) => reply.oneCompany || member.maker !== reply.parentMaker);
  return kept === null ? null : reply.seats.indexOf(kept);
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
 * graders on record, the earliest answered first, at most `cap`: a new grade would change the point's number, and with it what is argued and
 * written after it. The earliest, never today's pick among them: that one moves with who is there, while a close call's extra graders were
 * asked after every other had answered, so the first panel is the first by the record too. Only a panel that was cut short (`unfinished`: its
 * point was never saved, and everyone of the debate is there) is finished as it always was, by today's pick, when that holds the recorded
 * graders or is held by them.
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
  return Object.freeze(recorded.slice(0, input.cap));
}

type AnswerSeat = Readonly<{ providerRef: string; maker: string }>;
/**
 * ONE ANSWER'S SEATS BY ITS RECORD. Who wrote its first draft and who checked it keep those places, though the usual AI of the seat, away
 * then, is back (`wrote`, `checked`: who was answered there, the oldest first; the usual AI keeps its seat when it is among them). When the
 * one that wrote is of the checker's company, the text stays, since it is paid for, and another company's AI checks it: the first of
 * `mayCheck`, those that can be asked, in their order. Nobody of another company there: the usual seats, as if nothing were on record.
 * `stoodIn` and `checkedInPlace`: who wrote and who checked the draft in the usual AI's place, under a key of their own, the oldest first. Who
 * stood in keeps the writing when it would check now, or when one that checked its draft would write now.
 * `oneCompany`: a debate of one company, whose checker is picked off a list of its own.
 */
export function answerSeatsKept<S extends AnswerSeat>(input: Readonly<{ usual: Readonly<{ writer: S; checker: S }>; wrote: readonly string[];
  stoodIn?: readonly string[]; checked: readonly string[]; checkedInPlace?: readonly string[]; oneCompany: boolean;
  seatOf: (providerRef: string) => S | undefined; mayCheck: readonly S[] }>): Readonly<{ writer: S; checker: S }> {
  const { usual } = input;
  const kept = (own: S, there: readonly string[]): S =>
    there.length === 0 || there.includes(own.providerRef) ? own : input.seatOf(there.at(-1)!) ?? own;
  const stoodIn = input.wrote.length === 0 ? input.stoodIn ?? [] : [];
  const checkedIt = [...input.checked, ...input.checkedInPlace ?? []].includes(usual.writer.providerRef);
  const writer = stoodIn.includes(usual.checker.providerRef) ? usual.checker : kept(usual.writer, checkedIt && stoodIn.length > 0 ? stoodIn : input.wrote);
  const checker = input.oneCompany ? usual.checker : kept(usual.checker, input.checked);
  if (input.oneCompany || writer.maker !== checker.maker) return Object.freeze({ writer, checker });
  const other = input.mayCheck.find((seat) => seat.maker !== writer.maker);
  return other === undefined ? usual : Object.freeze({ writer, checker: other });
}

/**
 * Who corrects an answer whose writer is away (`correctedByWhoeverCan`). Who has a correction on record, the oldest first, the newest of
 * whom keeps that place: of the first writer's draft (`first`, its second round), and of a backup writer's (`backups`, two rounds later).
 * `backupsOf` gives the AIs that may write in another's place, one that is away only where it is named.
 */
export function revisionStandInsOf(corrected: Readonly<{ first: readonly string[]; backups?: readonly string[] }>,
  backupsOf: (answered: readonly string[]) => StoryCheckerBackups): RevisionStandIns {
  const { first, backups = [] } = corrected;
  return Object.freeze({ ...backupsOf([...new Set([...first, ...backups])]), neverAsked: refusedUnsent,
    correctedBy: (round: number) => (round > 2 ? backups : first).at(-1) ?? null });
}
