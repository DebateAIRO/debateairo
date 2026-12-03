import { z } from "zod";

export const QUESTION_NOT_STARTED = "QUESTION_NOT_STARTED" as const;
export const QUESTION_CHECK_UNAVAILABLE = "QUESTION_CHECK_UNAVAILABLE" as const;
/** The refusal screens a question can get; the crisis screen travels as CRISIS_SUPPORT_OFFERED instead. */
export const QUESTION_NOT_STARTED_SCREENS = ["REFUSE", "SENSITIVE"] as const;
export type QuestionNotStartedScreen = typeof QUESTION_NOT_STARTED_SCREENS[number];
export const QUESTION_CHECK_LIMITS = Object.freeze({
  /**
   * The longest wording the check may offer instead of a refused text (characters), whatever language it is in: a question's or an
   * own view's length, never a debate's.
   */
  alternativeMaxChars: 500
});
export const QUESTION_CHECK_ALTERNATIVE_MAX_CHARS = QUESTION_CHECK_LIMITS.alternativeMaxChars;
/**
 * V, 2026-10-28: `kind` is a subject id from the API's subjects file, so a subject added there needs no client change. `alternative`:
 * for a text that will be public and was refused for details that could identify a person, the same text written by the AI judge
 * without them, offered to the person to use or not; never started by itself and never kept.
 */
export type QuestionNotStarted = Readonly<{ kind: string; screen: QuestionNotStartedScreen; emergencyNumber: boolean; alternative?: string }>;

export const QuestionNotStartedSchema = z.object({
  error: z.literal(QUESTION_NOT_STARTED),
  message: z.literal(QUESTION_NOT_STARTED),
  kind: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/u),
  screen: z.enum(QUESTION_NOT_STARTED_SCREENS),
  emergency_number: z.boolean(),
  alternative: z.string().trim().min(1).max(QUESTION_CHECK_ALTERNATIVE_MAX_CHARS).optional()
}).strict();
