export const QUESTION_CHECK_FAILURE_CODES = [
  "QUESTION_CHECK_NOT_CONFIGURED",
  "QUESTION_CHECK_DOOR_REFUSED",
  "QUESTION_CHECK_TRANSPORT_FAILED",
  "QUESTION_CHECK_HTTP_STATUS",
  "QUESTION_CHECK_DEADLINE",
  "QUESTION_CHECK_ANSWER_NOT_JSON",
  "QUESTION_CHECK_ANSWER_SCHEMA",
  "QUESTION_CHECK_BUDGET_REFUSED",
  "QUESTION_CHECK_SPEND_RECORD_DOWN"
] as const;
export type QuestionCheckFailureCode = typeof QUESTION_CHECK_FAILURE_CODES[number];

export type QuestionCheckOutcome =
  | { outcome: "PASS" }
  | { outcome: "CRISIS" }
  /**
   * `kind` is the subject id from the subjects file (V, 2026-10-28); nothing of the question is kept. `alternative`: for a text that
   * will be public, the judge's wording of the text's first part without what was refused, when it gave a usable one; never kept.
   * `found`: for a dig on a public debate judged text by text, the typed texts (by the ids the server gave the judge) the details
   * were found in, each with its rewrite when a usable one came; never kept.
   */
  | { outcome: "REFUSE"; kind: string; screen: "REFUSE" | "SENSITIVE"; emergencyNumber: boolean; alternative?: string;
    found?: readonly Readonly<{ id: string; rewrite?: string }>[] }
  | { outcome: "UNAVAILABLE"; code: QuestionCheckFailureCode };
