/**
 * Preview practice, mode "debate" with `--wants-thing`: the end game (stage 1), the answer that is the very thing the person asked for.
 *
 * Plain words: with the switch, the practice person answers step 2's question about what they want to get with "a plan" (made-up words,
 * below), so the debate writes that plan as its main answer. After the debate this reads what was written and tells it in counts and yes
 * or no: never a word of the answer, and no price. It is its own block, so a reading that breaks costs only the block.
 */
import type { Pool } from "pg";
import type { PurposeAnswer } from "@debateai/contract";
import { PostgresPathResultsRepository } from "@debateai/db";
import { structureRepairOriginalKey } from "@debateai/providers";
import { END_GAME_ATTACK_PREFIX } from "@debateai/story";
import { readPracticeLedgerCalls } from "./practice-web.js";

/** The switch (debate mode only, with --start-step). */
export const PRACTICE_WANTS_THING_SWITCH = "--wants-thing";

const WISH = Object.freeze({
  en: Object.freeze({ question: "What do you want to get from this?", answer: "A plan I can follow",
    brief: "A plan with its steps in order: what to do first, what to do next, and how to tell whether it works." }),
  ro: Object.freeze({ question: "Ce doriți să obțineți?", answer: "Un plan pe care îl pot urma",
    brief: "Un plan cu pașii în ordine: ce se face întâi, ce urmează și cum se vede dacă merge." })
});

/** Step 2's answer of a practice person who wants a thing, in the question's language (a question id starts with its language). */
export function practiceWishOf(questionId: string): PurposeAnswer {
  return Object.freeze({ ...WISH[questionId === "ro" || questionId.startsWith("ro-") ? "ro" : "en"], result: true as const });
}

/** What the debate wrote, in counts. `attackers`: the AIs its receipt names to look for faults; `attacksAnswered`: those that answered. */
export type PracticeEndGameBlock = Readonly<{
  written: boolean; attackers: number; attacksAnswered: number; parts: number; lines: number; linesStillOpen: number; choices: number;
  checkingChanged: boolean;
}>;

/** Reads the first answer's end game, the attackers its receipt names and their calls. Not written: every count of the text is 0. */
export async function readPracticeEndGame(pool: Pool, runId: string): Promise<PracticeEndGameBlock> {
  const receipt = (await pool.query<{ envelope_basis: { shape?: { end_game_attackers?: unknown } } | null }>(
    "SELECT depth_params, envelope_basis FROM core.run WHERE run_id=$1", [runId])).rows[0]?.envelope_basis?.shape?.end_game_attackers;
  const answered = (await readPracticeLedgerCalls(pool, runId, "")).filter((call) => call.outcome === "OK")
    .map((call) => structureRepairOriginalKey(call.callSiteKey)).filter((key) => key.startsWith(END_GAME_ATTACK_PREFIX));
  const endGame = await new PostgresPathResultsRepository(pool).readEndGame(runId, "first");
  const lines = endGame?.parts.flatMap((part) => part.lines) ?? [];
  return Object.freeze({ written: endGame !== null, attackers: typeof receipt === "number" ? receipt : 0, attacksAnswered: new Set(answered).size,
    parts: endGame?.parts.length ?? 0, lines: lines.length, linesStillOpen: lines.filter((line) => line.state === "STILL_OPEN").length,
    choices: endGame?.choices.length ?? 0, checkingChanged: endGame !== null && endGame.checking_changed !== null });
}

/** report.md's lines: counts only. */
export function practiceEndGameLines(block: PracticeEndGameBlock | null): readonly string[] {
  if (block === null) return ["The answer the person asked for:", "", "- could not be read", ""];
  const faults = `- ${String(block.attacksAnswered)} of ${String(block.attackers)} AIs that looked for faults answered`;
  return ["The answer the person asked for:", "", ...(block.written
    ? [`- written: ${String(block.parts)} part(s), ${String(block.lines)} line(s), ${String(block.linesStillOpen)} still open; ${String(block.choices)} choice(s) explained`,
      faults, `- the check changed it: ${block.checkingChanged ? "yes" : "no"}`]
    : ["- not written: an ordinary answer came instead", faults]), ""];
}
