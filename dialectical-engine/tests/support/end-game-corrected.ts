/**
 * An end game the team corrected, as the public read serves one (CorrectedEndGame: the warning and its two texts, line by line, and nothing
 * else), and one whose reasons alone were corrected: its thing reads as it was written. Made-up words.
 */
import { CorrectedEndGameSchema, type CorrectedEndGame } from "../../packages/contract/src/index.js";

export const correctedGame = (harm: boolean, over: Partial<CorrectedEndGame["corrected"]> = {}): CorrectedEndGame => CorrectedEndGameSchema.parse({
  harm, corrected: { answer: ["Panettone for a home oven", "Butter: 160 g", "Bake it at 165 °C"], details: ["The lower heat is safer for the middle."], ...over }
});

/** Only the second text was corrected: the thing's lines as they were written, shorter reasons. */
export const reasonsCorrectedGame = (): CorrectedEndGame =>
  correctedGame(false, { answer: ["Two-day panettone", "Strong flour: 500 g", "Butter: 180 g"], details: ["Shorter reasons."] });

/** The warning line, as the owner approved it. */
export const ADVICE = "This is not professional advice. Check it with a qualified person before you act.";
