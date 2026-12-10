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
  alternativeMaxChars: 500,
  /** At most this many typed texts are named in one refusal: every pick, every path and the question, with room to spare. */
  typedTextsMax: 64
});
export const QUESTION_CHECK_ALTERNATIVE_MAX_CHARS = QUESTION_CHECK_LIMITS.alternativeMaxChars;

/**
 * Where a text the person typed for a dig on a public debate sits in the ask, as the server names it: `pick:<n>`, the ask's n-th pick
 * (counted from 0, in the order the page sent them); `path:<n>`, the n-th chosen path (counted from 0), whose words the person wrote;
 * `question`, the dig's own question line. The server issues these; the page reads them to find the box a note belongs under.
 */
export const QUESTION_CHECK_TYPED_TEXT_REF = /^(?:pick:\d{1,2}|path:\d{1,2}|question)$/u;

/**
 * One typed text the check found details in that could identify a person, on a dig on a public debate: where it is (`ref`), and the
 * check's proposed rewrite of it without those details, when it gave a usable one. A rewrite of `question` is of the question's first
 * part only (everything before its first empty line).
 */
export const QuestionCheckTypedTextSchema = z.object({
  ref: z.string().regex(QUESTION_CHECK_TYPED_TEXT_REF),
  rewrite: z.string().trim().min(1).max(QUESTION_CHECK_ALTERNATIVE_MAX_CHARS).optional()
}).strict();
export type QuestionCheckTypedText = Readonly<{ ref: string; rewrite?: string }>;

/**
 * V, 2026-10-28: `kind` is a subject id from the API's subjects file, so a subject added there needs no client change. `alternative`:
 * for a text that will be public and was refused for details that could identify a person, the same text written by the AI judge
 * without them, offered to the person to use or not; never started by itself and never kept. `typedTexts`: for a dig on a public debate
 * refused for such details, each text the person typed that they were found in, with its own proposed rewrite; never kept.
 */
export type QuestionNotStarted = Readonly<{ kind: string; screen: QuestionNotStartedScreen; emergencyNumber: boolean; alternative?: string;
  typedTexts?: readonly QuestionCheckTypedText[] }>;

export const QuestionNotStartedSchema = z.object({
  error: z.literal(QUESTION_NOT_STARTED),
  message: z.literal(QUESTION_NOT_STARTED),
  kind: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/u),
  screen: z.enum(QUESTION_NOT_STARTED_SCREENS),
  emergency_number: z.boolean(),
  alternative: z.string().trim().min(1).max(QUESTION_CHECK_ALTERNATIVE_MAX_CHARS).optional(),
  typed_texts: z.array(QuestionCheckTypedTextSchema).min(1).max(QUESTION_CHECK_LIMITS.typedTextsMax).optional()
}).strict();
