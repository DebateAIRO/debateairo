import { TypedDomainError } from "@debateai/kernel";
import { PreviewUnbilledRefusal, ProviderCallFailedError } from "@debateai/providers";
import type { EndGameLostAttack, StoryBackupCandidate, StoryCheckerBackups, StoryRoleMaker } from "@debateai/story";

/** The codes of a check that was not sent (own-company-checks.ts, and the runner's book of other companies' AIs). */
const NOT_SENT: ReadonlySet<string> = new Set(["CHECK_NOT_SENT", "OTHER_COMPANY_NOT_ASKED"]);

/**
 * WHO ATTACKS THE END GAME (design 2026-12-22). An attacker's call key is its seat (packages/story `endGameAttackKey`), decided before any
 * call: seat n first keeps the AI an earlier copy's record holds at its first key, ENDGAME:ATTACK:<n> (`recordedAt(n)`, the replay book's
 * answered routes there), while that AI may still sit; the seats still empty are then filled in order. So a recorded attack is always
 * asked again at its own key and replayed, never bought again at another seat's. A seat nobody can take is left out.
 */
export type AttackerSeat<T extends StoryRoleMaker = StoryBackupCandidate> = Readonly<{ n: number; seat: T }>;

/**
 * Seats 1 to `count` from `order`, the AIs that may sit, first to last. `groupOf` names what no two seats may share (a company, or a
 * model); `taken` the groups already spoken for.
 */
function seatsOf(order: readonly StoryBackupCandidate[], count: number, groupOf: (candidate: StoryBackupCandidate) => string, taken: Set<string>,
  recordedAt: (n: number) => readonly string[]): readonly AttackerSeat[] {
  const free = (candidate: StoryBackupCandidate): boolean => !taken.has(groupOf(candidate));
  const seats: (StoryBackupCandidate | null)[] = [];
  for (let n = 1; n <= count; n += 1) {
    const kept = recordedAt(n).map((ref) => order.find((candidate) => candidate.providerRef === ref))
      .find((candidate): candidate is StoryBackupCandidate => candidate !== undefined && free(candidate)) ?? null;
    if (kept !== null) taken.add(groupOf(kept));
    seats.push(kept);
  }
  for (let at = 0; at < seats.length; at += 1) {
    if (seats[at] !== null) continue;
    const next = order.find(free);
    if (next === undefined) break;
    taken.add(groupOf(next));
    seats[at] = next;
  }
  return Object.freeze(seats.flatMap((seat, at) => (seat === null ? [] : [Object.freeze({ n: at + 1, seat })])));
}

/**
 * Several companies: at most `count` (the receipt's `end_game_attackers`) seats, each of a company other than the writer's and than every
 * other seat's (the checker's company may attack). The writer's company is read from `makers` (before the sit-out filter), then from the
 * candidates; the seats are filled in the candidates' order, which the runner makes asked first, then cheapest.
 */
export function attackerSeats(backups: StoryCheckerBackups, writerRef: string, count: number,
  recordedAt: (n: number) => readonly string[] = () => []): readonly AttackerSeat[] {
  const writerMaker = [...(backups.makers ?? []), ...backups.candidates].find((entry) => entry.providerRef === writerRef)?.maker;
  return seatsOf(backups.candidates.filter((candidate) => candidate.providerRef !== writerRef), count, (candidate) => candidate.maker,
    new Set(writerMaker === undefined ? [] : [writerMaker]), recordedAt);
}

/**
 * One company wrote the debate: the attackers in the candidates' order, which the runner makes another company's AIs, where they can be asked,
 * then the company's other models, each model at most once. The model that wrote the answer attacks it only when it stands alone, on a fresh
 * call: with another to ask there are fewer attackers than `count`, never the writer in an empty seat (`oneCompanyLastAttacker` is asked when
 * none of them answered). A writer's attack an earlier copy
 * paid for keeps its seat. `modelOf` names the model behind a provider ref.
 */
export function oneCompanyAttackerSeats(backups: StoryCheckerBackups, writerRef: string, count: number, modelOf: (ref: string) => string,
  recordedAt: (n: number) => readonly string[] = () => []): readonly AttackerSeat[] {
  const writerModel = modelOf(writerRef);
  const others = backups.candidates.filter((candidate) => modelOf(candidate.providerRef) !== writerModel);
  const paidFor = Array.from({ length: count }, (_, at) => recordedAt(at + 1)).flat().includes(writerRef);
  const order = others.length > 0 && !paidFor ? others : [...others, ...backups.candidates.filter((candidate) => candidate.providerRef === writerRef)];
  return seatsOf(order, count, (candidate) => modelOf(candidate.providerRef), new Set(), recordedAt);
}

/** An attack that never became a paid one: it was not sent, or was refused before anything was billed. Anything else may have cost. */
function costNothing({ error }: EndGameLostAttack): boolean {
  const cause = error instanceof ProviderCallFailedError ? error.cause : error;
  return cause instanceof PreviewUnbilledRefusal || (cause instanceof TypedDomainError && NOT_SENT.has(cause.code));
}

/**
 * One company wrote the debate and not one attack on its answer came back (`lost`): the writer's own model attacks it once, as the last
 * resort, so the answer was read again before it is shown. It takes the first seat nobody was asked at, else the seat of an attack that cost
 * nothing: so at most `count` attacks can ever be billed, which is what the price counts. Null when every seat may have been paid for, when
 * the writer is one of the lost, and on a plan without attackers.
 */
export function oneCompanyLastAttacker(backups: StoryCheckerBackups, writerRef: string, count: number, modelOf: (ref: string) => string,
  lost: readonly EndGameLostAttack[]): AttackerSeat | null {
  const writer = backups.candidates.find((candidate) => candidate.providerRef === writerRef);
  if (writer === undefined || lost.some(({ providerRef }) => modelOf(providerRef) === modelOf(writerRef))) return null;
  const seats = Array.from({ length: count }, (_, at) => at + 1);
  const n = seats.find((seat) => lost.every((one) => one.n !== seat)) ?? seats.find((seat) => lost.some((one) => one.n === seat && costNothing(one)));
  return n === undefined ? null : Object.freeze({ n, seat: writer });
}
