import { purposeLinesAskForResult, type PurposeLines, type StartPathsSource } from "@debateai/contract";
import type { ShapeLegKind } from "./shape-plan.js";

/**
 * The ask contract's dig member: submit writes `{ dig_run: true }` on every dig's run (an ask with a parent or a public parent,
 * apps/api/src/start-paths-at-ask.ts `digAskContractMember`), and re-admission carries it. A dig's start shape does not say it is one
 * (a dig that names no pick builds its own list, RUN_BUILT, as a first debate does), and the database's own dig mark (0171's
 * identity.dig_run) is not the runner's to read; the run's own stored ask is.
 */
export const DIG_RUN_ASK_CONTRACT_MEMBER = "dig_run";

/** Whether a run's stored ask contract marks it a dig: only when the member is exactly true. */
export function digRunOfAskContract(askContract: unknown): boolean {
  return typeof askContract === "object" && askContract !== null
    && (askContract as Readonly<Record<string, unknown>>)[DIG_RUN_ASK_CONTRACT_MEMBER] === true;
}

/**
 * Intent first, part 2 (review of Task 5) — IS THIS RUN A RESULT DEBATE, pure, read once per run from what the run itself stores: its
 * ask contract (`readStoredAsk`) and its step-2 lines (`purposeLinesOf`), so a copy that resumes gets the same value. True only for a
 * start-step path debate that is not a dig and whose lines ask for a result. A dig never is: a dig's lines may be its first debate's
 * copy, `result` mark included (start-paths-at-ask.ts `sealStartPathsAtSetup`), and a dig keeps today's contract ids, packets and
 * charges. A dig of picks (DIG_PICKS) is refused by its source as well; a run whose stored ask is not read is not one.
 * And only a run whose receipt was minted with an end game (`receiptResult`: its shape carries `end_game_attackers`, Free's 0 included,
 * which register `askWritesEndGame` gives only under a settings version that writes end games). A run admitted under any other version, or
 * by the release before, is argued, charged and stored as today, whatever its lines ask.
 */
export function resultDebateOf(input: Readonly<{ pathsSource: StartPathsSource; askContract: unknown;
  lines: PurposeLines | null; receiptResult: boolean }>): boolean {
  if (!input.receiptResult) return false;
  if (input.pathsSource === "DIG_PICKS" || input.askContract === null || input.askContract === undefined) return false;
  return !digRunOfAskContract(input.askContract) && purposeLinesAskForResult(input.lines);
}

/**
 * `resultDebateOf` for a run, its stored ask read through `readAskContract` only when the run's paths are not a dig's picks: a dig of picks
 * is never a result debate, so its stored ask is never read and a read that would fail cannot stop it (Task 8, leftover a; Task 8 review,
 * fix 7 pins this by behaviour, not by the runner's text). A read that answers nothing reads as no ask.
 */
export async function resultDebateOfRun(input: Readonly<{ pathsSource: StartPathsSource; readAskContract: () => Promise<unknown>;
  lines: PurposeLines | null; receiptResult: boolean }>): Promise<boolean> {
  const askContract = input.pathsSource === "DIG_PICKS" || !input.receiptResult ? null : await input.readAskContract() ?? null;
  return resultDebateOf({ pathsSource: input.pathsSource, askContract, lines: input.lines, receiptResult: input.receiptResult });
}

/**
 * Intent first, part 2 (plan decision 2) — WHICH ARGUING LEG OF A RESULT DEBATE TAKES THE RESULT WORDING, pure. A result debate is one
 * whose person asked to be given a thing (`resultDebateOf`, read once per run). Only a round-1
 * point of a path debate argues about "the answer" itself, so only it is marked (wording D or E in place of the directive); a reply, a
 * defence, a scrutiny leg or a cross-reply argues about an earlier objection and keeps today's directive. Undefined: today's leg, byte
 * for byte (the mark is never written as false).
 */
export function resultLegMark(resultDebate: boolean, pathsRun: boolean, shapeLegKind: ShapeLegKind | undefined): true | undefined {
  return resultDebate && pathsRun && shapeLegKind === "POINT" ? true : undefined;
}
