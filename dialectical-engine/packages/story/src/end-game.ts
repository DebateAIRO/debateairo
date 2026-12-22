import type { EndGameLineState } from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";

/** An attacker's call on the end game: its prefix, read wherever a call is classified (an answer call, the answer checker's step). */
export const END_GAME_ATTACK_PREFIX = "ENDGAME:ATTACK:";

/**
 * Attacker `n` (1 to 3, its seat) at its `turn` (0 the first asking, 1 and on a later one): ENDGAME:ATTACK:<n + 3 × turn>, so no two
 * askings of any seat share a key, whichever copy of the run asks.
 */
export function endGameAttackKey(n: number, turn: number): string {
  if ((n !== 1 && n !== 2 && n !== 3) || !Number.isSafeInteger(turn) || turn < 0) {
    throw new TypedDomainError("END_GAME_ATTACK_CALL_SITE_INVALID", "An attack's call is of attacker 1 to 3, at a whole turn from 0");
  }
  return `${END_GAME_ATTACK_PREFIX}${String(n + 3 * turn)}`;
}

/**
 * THE END GAME AS ITS WRITER GIVES IT (design 2026-12-22, part 6): the reply's fields, read and not yet checked by code. `rests_on` names
 * refs of the material (notebook entries, paths, points, pages); `entries` says of every notebook entry whether the answer used it or why it
 * was set aside; `checking_changed` is the repair's sentence, null on a first writing. What is stored and shown is the contract's `EndGame`.
 */
export type EndGameDraft = Readonly<{
  title: string;
  parts: readonly {
    heading: string | null;
    lines: readonly { text: string; state: EndGameLineState; other: string | null; why: string | null; rests_on: readonly string[] }[];
  }[];
  choices: readonly { choice: string; why: string; rests_on: readonly string[] }[];
  entries: readonly { entry: string; used: boolean; why: string | null }[];
  why_this_version: string;
  stands_against: string;
  what_next: string;
  checking_changed: string | null;
}>;

/** What code can find wrong with a draft against the notebook (apps/runner/src/end-game-checks.ts). The one list of these kinds. */
export type EndGameGapKind =
  | "SETTLED_MISSING"
  | "SETTLED_AMOUNT_DIFFERS"
  | "OPEN_NOT_SHOWN"
  | "EXAMPLE_NOT_PLACED"
  | "ENTRY_NOT_ACCOUNTED"
  | "AMOUNT_NOT_FOUND";
