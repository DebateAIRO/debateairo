import { z } from "zod";

/*
 * The counts of AI calls by what they were for (./run-calls.ts says what a call is and what each kind means). Here, apart from
 * the rest of the run's calls, so the public page's shapes (./web.ts) can name a dig's calls without the contract's modules
 * importing each other in a circle. Counts only.
 */

export const CALL_KINDS = Object.freeze(["WEB", "ARGUING", "SCORING", "CHECKING", "SUMMING", "ANSWER", "STORY", "OTHER"] as const);
export type CallKind = typeof CALL_KINDS[number];

/** The most calls or retries one kind may count. */
export const CALL_COUNT_LIMITS = Object.freeze({ countMax: 100_000 });

const count = z.number().int().min(0).max(CALL_COUNT_LIMITS.countMax);

/** One kind's calls: first tries and retries. A kind with neither is left out. */
export const CallCountSchema = z.object({ kind: z.enum(CALL_KINDS), calls: count, retries: count }).strict()
  .refine((one) => one.calls + one.retries > 0, { message: "A kind with no calls is left out" });
export type CallCount = z.infer<typeof CallCountSchema>;

/** Kinds in CALL_KINDS order, each at most once. */
export const CallCountsSchema = z.array(CallCountSchema).max(CALL_KINDS.length).superRefine((counts, context) => {
  const order = counts.map((one) => CALL_KINDS.indexOf(one.kind));
  if (order.some((at, index) => index > 0 && at <= order[index - 1]!)) {
    context.addIssue({ code: "custom", message: "Kinds are listed once each, in their order" });
  }
});

/**
 * A dig's own AI calls as a public page shows it under the dig: its total, and its calls by kind (its paths' and its own added
 * together) when the page's copy of the dig kept them. Counts only. `counts` is absent for a copy written before copies kept
 * the kinds: the page then shows the total alone.
 */
export const PublicDigCallsSchema = z.object({
  total: z.number().int().min(0).max(CALL_COUNT_LIMITS.countMax * 2 * CALL_KINDS.length),
  counts: CallCountsSchema.optional()
}).strict();
export type PublicDigCalls = z.infer<typeof PublicDigCallsSchema>;

