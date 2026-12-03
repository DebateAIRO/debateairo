/*
 * The owner's "Make public" press on the stand-in (POST /v1/runs/:id/publish and the approval panel's GET/POST
 * /v1/runs/:id/publication-review), with every answer the API can give, so each state of the page can be seen.
 * `/__mock/set?publish=…` picks the answer; `publishdelay=<seconds>` holds it that long (the checks run inside the request, which can take
 * a minute or two). As on the API, the press needs a step-up grant given for exactly this debate (the passkey-after-sign-in module's:
 * any password and six digits but 000000), and a debate that is already public, not finished, or not the asker's answers 404; a dig 409.
 * OFF is the API with publishing not set up (503 PUBLICATION_UNAVAILABLE). LOST and LATE play an answer that never reaches the page
 * (504 from the website's server): LOST publishes nothing, LATE publishes all the same, as the API goes on when the browser has left.
 */

export const PUBLISH_OUTCOMES = [
  "PUBLISH", "TERMS", "ILLEGAL", "PERSONAL", "MIXED", "UNSURE", "UNSURE_PERSONAL", "APPROVAL", "UNAVAILABLE", "REMOVED", "LIMIT", "OFF", "LOST", "LATE"
] as const;
export type PublishOutcome = (typeof PUBLISH_OUTCOMES)[number];

const REFUSED_MESSAGE = "The content check refused to publish this debate. It stays private.";

/** The refusal statement each refusal answer carries (PublicationRefusalStatementSchema). Tables, not switches: the source audit asks every
 *  switch for an exhaustive fall-through. */
const STATEMENTS: Readonly<Partial<Record<PublishOutcome, Record<string, unknown>>>> = {
  TERMS: { outcome: "BLOCK", parts: ["ARGUMENTS"], ground: "TERMS" },
  ILLEGAL: { outcome: "BLOCK", parts: ["SUMMARY", "ARGUMENTS"], ground: "TERMS_AND_POSSIBLY_ILLEGAL" },
  PERSONAL: { outcome: "BLOCK", parts: ["QUESTION", "STORY"], ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION", "STORY"] } },
  MIXED: { outcome: "BLOCK", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS", personal_details: { parts: ["QUESTION"] } },
  UNSURE: { outcome: "UNSURE", parts: ["ARGUMENTS"], ground: "TERMS" },
  UNSURE_PERSONAL: { outcome: "UNSURE", parts: ["QUESTION"], ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION"] } }
};

/** The answers that are not a content refusal and not a publish. */
const OTHER_ANSWERS: Readonly<Partial<Record<PublishOutcome, Readonly<{ status: number; error: string; headers?: Readonly<Record<string, string>> }>>>> = {
  APPROVAL: { status: 409, error: "PUBLICATION_APPROVAL_REQUIRED" },
  UNAVAILABLE: { status: 503, error: "PUBLICATION_CHECK_UNAVAILABLE" },
  REMOVED: { status: 410, error: "DEBATE_REMOVED_BY_CHECK" },
  // The API's admission refusal says when to try again.
  LIMIT: { status: 429, error: "ADMISSION_RATE_LIMITED", headers: { "retry-after": "60" } },
  OFF: { status: 503, error: "PUBLICATION_UNAVAILABLE" },
  LOST: { status: 504, error: "GATEWAY_TIMEOUT" },
  LATE: { status: 504, error: "GATEWAY_TIMEOUT" }
};

/** Whether the debate is public after this answer: a publish, and LATE (published though the answer was lost). */
export function publishPublishes(outcome: PublishOutcome): boolean {
  return outcome === "PUBLISH" || outcome === "LATE";
}

/** The publish route's answer for this setting: its status, body and headers (a published answer names the page `publicRef`). */
export function publishAnswer(outcome: PublishOutcome, publicRef: string): Readonly<{ status: number; body: Record<string, unknown>; headers: Readonly<Record<string, string>> }> {
  const statement = STATEMENTS[outcome];
  if (statement !== undefined) {
    return { status: 409, body: { error: "PUBLICATION_CONTENT_REFUSED", message: REFUSED_MESSAGE, statement: { automated: true, visibility: "PRIVATE", ...statement } }, headers: {} };
  }
  const other = OTHER_ANSWERS[outcome];
  if (other !== undefined) return { status: other.status, body: { error: other.error, message: other.error }, headers: other.headers ?? {} };
  // As the API: 201 with the publish's two fields.
  return { status: 201, body: { state: "PUBLISHED", public_ref: publicRef }, headers: {} };
}

/** The approval panel's read: flagged for one category while the setting asks for approval; under review once asked. */
export function publicationReviewOf(outcome: PublishOutcome, asked: boolean): Record<string, unknown> {
  const flagged = outcome === "APPROVAL";
  return {
    flagged,
    state: flagged && asked ? "UNDER_REVIEW" : "NONE",
    categories: flagged ? ["SUICIDE_OR_HARM_TO_OTHERS"] : [],
    asks_used: asked ? 1 : 0,
    may_ask: flagged && !asked,
    refusal: null
  };
}
