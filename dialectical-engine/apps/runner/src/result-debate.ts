import { purposeLinesAskForResult, resultBriefOf, type PublicMaterial, type PurposeLines, type StartPathsSource } from "@debateai/contract";
import type { AnswerLeg } from "@debateai/judgement";
import { exhaustive, heldScrutinyRoundsOf } from "@debateai/kernel";
import type { RunWords } from "./run-words.js";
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
 * The end game, stage 2, Task 20: the ask contract's mark of a dig in a debate that has an answer of the new kind. Submit writes it beside
 * `dig_run` (apps/api/src/start-paths-at-ask.ts `digAskContractMember`), only under a settings version that writes end games; re-admission
 * and a hand-over to a new release keep it as it is. `version` and `ref`: the answer's version and its open point the dig was started from,
 * both null when it was started from none.
 */
export const DIG_END_GAME_ASK_CONTRACT_MEMBER = "dig_end_game";
export type DigEndGameMark = Readonly<{ version: string | null; ref: string | null }>;

/** The mark of a run's stored ask; null on a run that is no dig, without the member, or with one of another form. */
export function digEndGameOfAskContract(askContract: unknown): DigEndGameMark | null {
  if (!digRunOfAskContract(askContract)) return null;
  const mark = (askContract as Readonly<Record<string, unknown>>)[DIG_END_GAME_ASK_CONTRACT_MEMBER];
  if (typeof mark !== "object" || mark === null) return null;
  const { version, ref } = mark as Readonly<Record<string, unknown>>;
  return (version === null || typeof version === "string") && (ref === null || typeof ref === "string") ? Object.freeze({ version, ref }) : null;
}

/**
 * Beside that mark, whether the dig goes on a public page (its own, or a private copy of one): submit's word, from what Start admitted. The
 * run cannot tell by itself, since the page joins it a moment after it starts.
 */
export const DIG_ON_PAGE_ASK_CONTRACT_MEMBER = "dig_on_page";

/** That word: null on a run that is no dig, and on one stored without it (before this member) or with another value. */
export function digOnPageOfAskContract(askContract: unknown): boolean | null {
  if (!digRunOfAskContract(askContract)) return null;
  const said = (askContract as Readonly<Record<string, unknown>>)[DIG_ON_PAGE_ASK_CONTRACT_MEMBER];
  return typeof said === "boolean" ? said : null;
}

/**
 * The end game, stage 2, Task 28b: the ask contract's mark of a run whose paths read their own complete examples whole while they argue. Submit
 * writes it at Start (apps/api/src/start-paths-at-ask.ts `ownExamplesAskContractMember`), where the price counted that reading; re-admission
 * writes it anew for a first debate and carries a dig's.
 */
export const OWN_EXAMPLES_ASK_CONTRACT_MEMBER = "own_examples";

/** Whether a run's paths read their own examples: only when the member is exactly true, so a run stored before the member existed does not. */
export function readsOwnExamplesOf(askContract: unknown): boolean {
  return typeof askContract === "object" && askContract !== null
    && (askContract as Readonly<Record<string, unknown>>)[OWN_EXAMPLES_ASK_CONTRACT_MEMBER] === true;
}

/**
 * The end game, stage 2, Task 35a: the ask contract's mark of a first debate that keeps half of its extra rounds for what is left open. Submit
 * writes it at Start (apps/api/src/start-paths-at-ask.ts `heldRoundsAskContractMember`), where the price counted it so; re-admission writes it
 * anew from the new receipt.
 */
export const HELD_ROUNDS_ASK_CONTRACT_MEMBER = "held_rounds";

/** Whether a run holds rounds back: only when the member is exactly true, so a run stored before the member existed argues every round. */
export function holdsRoundsOf(askContract: unknown): boolean {
  return typeof askContract === "object" && askContract !== null
    && (askContract as Readonly<Record<string, unknown>>)[HELD_ROUNDS_ASK_CONTRACT_MEMBER] === true;
}

/** What a run works for: FIRST writes the person's answer (a result debate); DIG is a dig in a debate that has one. */
export type AnswerRole = "FIRST" | "DIG";
/** The role and what the person wants of the answer, as they put it. */
export type RunAnswerRole = Readonly<{ role: AnswerRole; wanted: string }>;

/**
 * WHETHER A RUN WRITES THE THING ITS PERSON ASKED FOR, pure (Ruling 107): the brief, the words it was asked in and how many AIs attack it (its
 * receipt's count, Free's 0 included); null for every other run. The rounds held back and the end game itself both ask it, so that no round is
 * held in a run that then writes no such answer.
 */
export function writesEndGameOf(input: Readonly<{ role: AnswerRole | null; attackers: number | undefined; lines: PurposeLines | null }>):
  Readonly<{ brief: string; askedFor: string; attackers: number }> | null {
  if (input.role !== "FIRST" || input.attackers === undefined) return null;
  const brief = resultBriefOf(input.lines);
  const askedFor = input.lines?.answers?.find((answer) => answer.result === true)?.answer;
  return brief === null || askedFor === undefined ? null : Object.freeze({ brief, askedFor, attackers: input.attackers });
}

/**
 * How many of the paid extra rounds are argued before the answer, and how many things left open the held ones could argue in their stead: a
 * round's points each (`heldScrutinyRoundsOf`: half, rounded up, is held). Without an answer to write or without the mark: every round, no place.
 */
export function leftoverPlacesOf(input: Readonly<{ writesEndGame: boolean; holdsRounds: boolean; rounds: number; points: number }>):
  Readonly<{ rounds: number; places: number }> {
  const held = input.writesEndGame && input.holdsRounds ? heldScrutinyRoundsOf(input.rounds) : 0;
  return Object.freeze({ rounds: input.rounds - held, places: held * input.points });
}

/**
 * What the page a dig was started on was asked for; null when its material holds no end game. A page staff corrected no longer says it: the
 * page's own question stands for it, as in the answer written after such a dig (end-game-after-dig.ts).
 */
export function wishOf(material: Pick<PublicMaterial, "question" | "end_game_base">): string | null {
  const endGame = material.end_game_base?.end_game;
  if (endGame === undefined) return null;
  return "corrected" in endGame ? material.question : endGame.asked_for;
}

/** What a look for that page's wish finds; NOT_JOINED_YET: the dig has no copy of a page yet. */
export type DigWish = Readonly<{ wish: string | null }> | "NOT_JOINED_YET";
/**
 * How long a dig waits for the page its AIs read, from its start; the wait for the material a "try again" keeps is the same one.
 */
export const DIG_PAGE_WAIT_MS = 2 * 60_000;
/** How long a dig sleeps between two looks for its public page. */
const PUBLIC_PAGE_PAUSE_MS = 3_000;

/**
 * WHICH ROLE A RUN HAS IN THE PERSON'S ANSWER, read once per run from what is stored, or null: a run that argues, judges and reads as before.
 * FIRST is exactly `resultDebateOf`. DIG is a dig whose stored ask holds the mark. What is wanted: of a dig on no page, the brief of its own
 * stored lines (its parent's, copied), and nothing is looked for or waited for; of a dig that goes on a public page (`dig_on_page`), the wish of
 * that page alone. Its own lines never count there (Ruling 137): the author's may hold the sentence staff took off the page. A dig stored without
 * that word (before it was written) has no role: which of the two it is cannot be told, and every copy of
 * it answers alike.
 *
 * That page joins the run a moment after the run starts, so a dig waits for it in place (Ruling 123), until `DIG_PAGE_WAIT_MS` after
 * `startedAt`: a refusal would use up the debate's one automatic retry. After it, and for a page without a wish, the dig runs as before, with
 * one line in the log. A page that cannot be read counts as one not joined yet. `wait` is the runner's own and throws once its copy must end.
 *
 * A stored ask that cannot be read fails a first debate whose receipt holds an end game, and no other run: a dig never fails for its mark.
 */
export async function answerRoleOfRun(input: Readonly<{ pathsSource: StartPathsSource; readAskContract: () => Promise<unknown>;
  lines: PurposeLines | null; receiptResult: boolean; publicAskedFor: () => Promise<DigWish>;
  wait: (ms: number) => Promise<void>; startedAt: number; now: () => number; log: (event: string, detail: Record<string, unknown>) => void }>):
  Promise<RunAnswerRole | null> {
  let askContract: unknown;
  try {
    askContract = await input.readAskContract();
  } catch (error) {
    if (input.receiptResult && input.pathsSource !== "DIG_PICKS") throw error;
    input.log("ANSWER_ROLE_ASK_UNREAD", {});
    return null;
  }
  const brief = resultBriefOf(input.lines);
  if (resultDebateOf({ pathsSource: input.pathsSource, askContract, lines: input.lines, receiptResult: input.receiptResult })) {
    return brief === null ? null : Object.freeze({ role: "FIRST", wanted: brief });
  }
  if (digEndGameOfAskContract(askContract) === null) return null;
  const onPage = digOnPageOfAskContract(askContract);
  if (onPage === null) {
    input.log("DIG_END_GAME_PAGE_UNSAID", {});
    return null;
  }
  if (!onPage) {
    if (brief !== null) return Object.freeze({ role: "DIG", wanted: brief });
    input.log("DIG_END_GAME_WITHOUT_WISH", {});
    return null;
  }
  const until = input.startedAt + DIG_PAGE_WAIT_MS;
  for (;;) {
    let unread = false;
    const page = await input.publicAskedFor().catch(() => { unread = true; return "NOT_JOINED_YET" as const; });
    if (page !== "NOT_JOINED_YET") {
      if (page.wish !== null) return Object.freeze({ role: "DIG", wanted: page.wish });
      input.log("DIG_END_GAME_WITHOUT_WISH", {});
      return null;
    }
    const left = until - input.now();
    if (left <= 0) {
      input.log("DIG_END_GAME_NOT_JOINED", unread ? { unread: true } : {});
      return null;
    }
    await input.wait(Math.min(PUBLIC_PAGE_PAUSE_MS, left));
  }
}

/**
 * The end game, stage 2, Task 21 (plan Rulings 41, 42 and 65) — WHAT AN ARGUING LEG STANDS ON, pure, in a path debate that works for an
 * answer (a role, FIRST or DIG): the answer itself (POINT), a point that speaks against it (REPLY) or one that defends it (THROUGH), so
 * that the leg's words are true of the text beside it. `kind`: POINT for every leg on the path's opening; a reply and a defence, a scrutiny
 * round's too, follow the side their parent speaks on (`speaksAgainstAnswer`). A cross-reply is never marked: a path debate makes none.
 * Undefined, never written on the leg: today's leg, byte for byte.
 */
export function answerLegOf(input: Readonly<{ role: AnswerRole | null; pathsRun: boolean; kind: ShapeLegKind; parentAgainst: boolean }>): AnswerLeg | undefined {
  if (input.role === null || !input.pathsRun) return undefined;
  switch (input.kind) {
    case "POINT": return "POINT";
    case "REPLY":
    case "DEFENCE": return input.parentAgainst ? "REPLY" : "THROUGH";
    case "CROSS": return undefined;
    default: return exhaustive(input.kind);
  }
}

/**
 * The end game, stage 2, Task 22 (plan Rulings 45 and 46) — WHAT THE JUDGES OF A RUN READ BESIDE THE QUESTION, pure: in a run that argues for
 * an answer, what the person asked for, as they put it, so that a point is judged by what it is worth to that answer. Its presence is what
 * picks the wording of the three judging calls (packages/judgement `answer-judge-prompts.ts`), so THIS IS THE ONE PLACE where a run's judges get
 * one wording or the other; the runner settles it once, before any judge is asked, and every review, single panel call and grouped panel call
 * takes that one value. It comes from the run's words (./run-words.ts `runWordsOf`): what the debate's first recorded judge was told, so a copy
 * that goes on with it, under this release or another, finds every recorded judge again. Nothing without a wish, never an empty one, and nothing
 * on a run whose receipt guides no lengths (`lengthed`): the wording that names the answer always states a length.
 */
export type JudgesWanted = Readonly<{ wanted?: string }>;
export function judgesWantedOf(words: Pick<RunWords, "wanted">, lengthed: boolean): JudgesWanted {
  return words.wanted === null || !lengthed ? {} : Object.freeze({ wanted: words.wanted });
}

/**
 * The end game, stage 2, Task 23 (plan Rulings 47, 86 and 110) — WHAT THE ROUND THAT LOOKS FOR MISSING PATHS READS BESIDE THE QUESTION, pure:
 * in a first debate that asks for a thing, what the person asked for, so that it names what the answer still needs. Its presence is what picks
 * that round's instruction (packages/map `pathGapSpec`; a blank one counts as none), so THIS IS THE ONE PLACE where a run's gap round gets one
 * instruction or the other; the runner settles it once, before the round is asked. Nothing in a dig, whatever it works for: beside the whole
 * wish, everything but the point it digs into would look missing. Nothing without a role. And nothing in a first debate that began in other words
 * (./run-words.ts): its gap round was asked in today's.
 */
export type GapWanted = Readonly<{ wanted?: string }>;
export function gapWantedOf(words: Pick<RunWords, "arguing">, role: RunAnswerRole | null): GapWanted {
  return words.arguing === "ANSWER" && role?.role === "FIRST" ? Object.freeze({ wanted: role.wanted }) : {};
}
