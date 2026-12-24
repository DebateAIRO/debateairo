import { z } from "zod";
import { START_STEP_LIMITS } from "@debateai/kernel";
import { DigLinkPlaceSchema } from "./account-memory.js";
import { BeforeStartIdSchema } from "./before-start.js";
import { StartRefSchema } from "./start-paths.js";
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
 * person's own debate (`parent_run_id`), from the public page (`public_ref`, and `dig_ref` under a contribution), or from the person's
 * private copy of that public page (`keep_private: true`), so a page can never hand the AI words of its own. `place` is the map's own name
 * for the point: "w" (what would change the answer), "o:<n>" (an objection), "more-<id>" (a path left out before Start), "p:<node>" (a
 * still-argued point under a path), or "path:<id>" (a whole path).
 *
 * `keep_private: true`: the dig is kept on the person's private copy of the public page `public_ref`, as Start's `keep_private` keeps it (a
 * dig started inside the copy, or on the public page with "Keep this dig private" ticked). `dig_ref` names the dig the place belongs to as
 * the copy shows it: a public dig's reference, or the reference of one of the person's own digs' rows on the copy. The brief is written from
 * the copy's own text of the place and checked as Start would check that dig; with no copy yet, from the public page the dig would make it
 * from. Only while the site offers private copies: before, a request with it is malformed, as it always was.
 */
/** The page reads the brief's signed lines (`words_ref`): a page that does not say so gets the brief's older shape, without them. */
const ReadsWordsRef = z.literal(true).optional();
export const DigBriefRequestSchema = z.union([
  z.object({ parent_run_id: z.uuid(), place: DigLinkPlaceSchema, reads_words_ref: ReadsWordsRef,
    before_start_id: BeforeStartIdSchema.optional() }).strict(),
  z.object({ public_ref: z.uuid(), dig_ref: z.uuid().optional(), place: DigLinkPlaceSchema, reads_words_ref: ReadsWordsRef,
    before_start_id: BeforeStartIdSchema.optional() }).strict(),
  z.object({ public_ref: z.uuid(), dig_ref: z.uuid().optional(), place: DigLinkPlaceSchema, keep_private: z.literal(true), reads_words_ref: ReadsWordsRef,
    before_start_id: BeforeStartIdSchema.optional() }).strict()
]);
export type DigBriefRequest = z.infer<typeof DigBriefRequestSchema>;

const BriefLine = (max: number) => z.string().trim().min(1).max(max);

/**
 * The brief, in the debate's language. `goal_question`: one question that, answered, settles the point (never whether it "would change
 * the answer"). `candidates`: the answers the dig weighs against each other. `done_when`: one sentence, what counts as settled.
 * `already_found`: lines from beside the point the dig must not redo. `questions`: to the person, only when the dig cannot be aimed
 * without them, each with its answers to choose from. `needs_facts`: settling it needs facts that reasoning alone cannot supply.
 * `note_for_debaters`: two or three sentences for the AIs who argue the dig (what is already found, the candidates, what counts as
 * settled); it travels with the dig as a line of its question (apps/ui/lib/v4/askText.ts digQuestion). `note_per_candidate`: the same
 * for a dig of one path for each candidate, which tells each path's AIs to argue how likely its candidate is and what would follow from
 * it; it travels in place of `note_for_debaters` only with such a dig. Absent from a brief written before it was asked for: such a brief
 * offers one path only.
 */
export const DigBriefSchema = z.object({
  goal_question: BriefLine(DIG_BRIEF_LIMITS.goalQuestionMaxChars),
  candidates: z.array(BriefLine(DIG_BRIEF_LIMITS.candidateMaxChars)).min(DIG_BRIEF_LIMITS.candidatesMin).max(DIG_BRIEF_LIMITS.candidatesMax),
  done_when: BriefLine(DIG_BRIEF_LIMITS.doneWhenMaxChars),
  already_found: z.array(BriefLine(DIG_BRIEF_LIMITS.alreadyFoundMaxChars)).max(DIG_BRIEF_LIMITS.alreadyFoundMax),
  questions: z.array(ClarifyQuestionSchema).max(DIG_BRIEF_LIMITS.questionsMax),
  needs_facts: z.boolean(),
  note_for_debaters: BriefLine(DIG_BRIEF_LIMITS.noteMaxChars),
  note_per_candidate: BriefLine(DIG_BRIEF_LIMITS.noteMaxChars).optional()
}).strict();
export type DigBrief = z.infer<typeof DigBriefSchema>;

/**
 * "How wide": a candidate as a path of the dig of its own, as the server signed it. `title` and `question` are the words the ask sends
 * for that path (the question is the candidate as the AI wrote it, the title its first line cut to a path title's length), and `ref`
 * is the server's signature over them, the debate, the point and the brief's whole list of candidates (the start step's signed
 * reference for an AI's combined question, apps/api/src/start-step/signing.ts), so the ask can prove the path is the AI's words and not
 * the person's. Sent back as a path whose one member is `{ candidate_no }` and whose `combine_ref` is `ref`.
 */
export const DigBriefCandidatePathSchema = z.object({
  title: BriefLine(START_STEP_LIMITS.pathTitleMaxChars),
  question: BriefLine(DIG_BRIEF_LIMITS.candidateMaxChars),
  ref: StartRefSchema
}).strict();
export type DigBriefCandidatePath = z.infer<typeof DigBriefCandidatePathSchema>;

/**
 * The answer. `AI`: the brief, and (where this site signs them) `candidate_paths`, one per candidate in the brief's order, for a dig
 * of one path per candidate; absent, the page offers one path only. `NONE`: no brief (the call failed or was too slow, the person's pool
 * or limit is spent, the point could not be read, or this deployment has no paid AI): the page offers the point's own words as the
 * question, and the person can still dig.
 */
export const DigBriefResponseSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("AI"), brief: DigBriefSchema,
    candidate_paths: z.array(DigBriefCandidatePathSchema).min(DIG_BRIEF_LIMITS.candidatesMin).max(DIG_BRIEF_LIMITS.candidatesMax).optional(),
    // The brief's own lines (its goal question, its notes, each offered answer as carried), signed for this person, debate and point; sent
    // back as the ask's `dig_brief_ref`. No word rides it. Absent: the site signs none, and the dig's question counts as the person's.
    words_ref: StartRefSchema.optional() })
    .strict().superRefine((answer, context) => {
      if (answer.candidate_paths !== undefined && (answer.candidate_paths.length !== answer.brief.candidates.length
        || answer.candidate_paths.some((path, at) => path.question !== answer.brief.candidates[at]))) {
        context.addIssue({ code: "custom", path: ["candidate_paths"], message: "one signed path per candidate, in the brief's order, with its words" });
      }
    }),
  z.object({ source: z.literal("NONE") }).strict()
]);
export type DigBriefResponse = z.infer<typeof DigBriefResponseSchema>;
