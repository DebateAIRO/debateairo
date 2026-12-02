import { z } from "zod";
import { DigLinkPlaceSchema } from "./account-memory.js";
import { ClarifyQuestionSchema } from "./web.js";

/**
 * THE DIG BRIEF, on the wire. Before a dig starts, one small AI call reads the point the person chose and only what stands beside it
 * on the map, and writes what the dig will try to settle: one real question, two or three candidate answers, what would count as
 * settled, what was already found there, and at most two questions to the person. The page shows it before anything of the dig is
 * spent; the dig's question is then the brief's question (edited or not). The brief never blocks a dig: with no brief the page
 * offers the point's own words as the question.
 *
 * This file imports only zod and the contract's leaf modules, never ./index.js (the module-cycle reason account-memory.ts gives).
 */
export const DIG_BRIEF_LIMITS = Object.freeze({
  goalQuestionMaxChars: 400,
  candidatesMin: 2,
  candidatesMax: 3,
  candidateMaxChars: 200,
  doneWhenMaxChars: 300,
  alreadyFoundMax: 4,
  alreadyFoundMaxChars: 240,
  questionsMax: 2,
  noteMaxChars: 700
});

/**
 * POST /v1/asks/dig-brief: which point is dug, and nothing else. The server reads the point's words and its neighbours itself, from the
 * person's own debate (`parent_run_id`) or from the public page (`public_ref`, and `dig_ref` under a contribution), so a page can never
 * hand the AI words of its own. `place` is the map's own name for the point: "w" (what would change the answer), "o:<n>" (an objection),
 * "more-<id>" (a path left out before Start), "p:<node>" (a still-argued point under a path), or "path:<id>" (a whole path).
 */
export const DigBriefRequestSchema = z.union([
  z.object({ parent_run_id: z.uuid(), place: DigLinkPlaceSchema }).strict(),
  z.object({ public_ref: z.uuid(), dig_ref: z.uuid().optional(), place: DigLinkPlaceSchema }).strict()
]);
export type DigBriefRequest = z.infer<typeof DigBriefRequestSchema>;

const BriefLine = (max: number) => z.string().trim().min(1).max(max);

/**
 * The brief, in the debate's language. `goal_question`: one question that, answered, settles the point (never whether it "would change
 * the answer"). `candidates`: the answers the dig weighs against each other. `done_when`: one sentence, what counts as settled.
 * `already_found`: lines from beside the point the dig must not redo. `questions`: to the person, only when the dig cannot be aimed
 * without them, each with its answers to choose from. `needs_facts`: settling it needs facts that reasoning alone cannot supply.
 * `note_for_debaters`: two or three sentences for the AIs who argue the dig (what is already found, the candidates, what counts as
 * settled); it travels with the dig as a line of its question (apps/ui/lib/v4/askText.ts digQuestion).
 */
export const DigBriefSchema = z.object({
  goal_question: BriefLine(DIG_BRIEF_LIMITS.goalQuestionMaxChars),
  candidates: z.array(BriefLine(DIG_BRIEF_LIMITS.candidateMaxChars)).min(DIG_BRIEF_LIMITS.candidatesMin).max(DIG_BRIEF_LIMITS.candidatesMax),
  done_when: BriefLine(DIG_BRIEF_LIMITS.doneWhenMaxChars),
  already_found: z.array(BriefLine(DIG_BRIEF_LIMITS.alreadyFoundMaxChars)).max(DIG_BRIEF_LIMITS.alreadyFoundMax),
  questions: z.array(ClarifyQuestionSchema).max(DIG_BRIEF_LIMITS.questionsMax),
  needs_facts: z.boolean(),
  note_for_debaters: BriefLine(DIG_BRIEF_LIMITS.noteMaxChars)
}).strict();
export type DigBrief = z.infer<typeof DigBriefSchema>;

/**
 * The answer. `AI`: the brief. `NONE`: no brief (the call failed or was too slow, the person's pool or limit is spent, the point could not
 * be read, or this deployment has no paid AI): the page offers the point's own words as the question, and the person can still dig.
 */
export const DigBriefResponseSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("AI"), brief: DigBriefSchema }).strict(),
  z.object({ source: z.literal("NONE") }).strict()
]);
export type DigBriefResponse = z.infer<typeof DigBriefResponseSchema>;
