/*
 * The owner's "Make public" press on the stand-in (POST /v1/runs/:id/publish and the approval panel's GET/POST
 * /v1/runs/:id/publication-review), with every answer the API can give, so each state of the page can be seen.
 * `/__mock/set?publish=…` picks the answer; `publishdelay=<seconds>` holds it that long (the checks run inside the request, which can take
 * a minute or two). The step-up grant is the passkey-after-sign-in module's (any password and six digits but 000000).
 */

export const PUBLISH_OUTCOMES = [
  "PUBLISH", "TERMS", "ILLEGAL", "PERSONAL", "MIXED", "UNSURE", "UNSURE_PERSONAL", "APPROVAL", "UNAVAILABLE", "REMOVED", "LIMIT"
] as const;
export type PublishOutcome = (typeof PUBLISH_OUTCOMES)[number];

const REFUSED_MESSAGE = "The content check refused to publish this debate. It stays private.";

/** The refusal statement each refusal answer carries (PublicationRefusalStatementSchema). */
function statementOf(outcome: PublishOutcome): Record<string, unknown> | null {
  const base = { automated: true, visibility: "PRIVATE" };
  switch (outcome) {
    case "TERMS": return { ...base, outcome: "BLOCK", parts: ["ARGUMENTS"], ground: "TERMS" };
    case "ILLEGAL": return { ...base, outcome: "BLOCK", parts: ["SUMMARY", "ARGUMENTS"], ground: "TERMS_AND_POSSIBLY_ILLEGAL" };
    case "PERSONAL": return { ...base, outcome: "BLOCK", parts: ["QUESTION", "STORY"], ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION", "STORY"] } };
    case "MIXED": return { ...base, outcome: "BLOCK", parts: ["QUESTION", "ARGUMENTS"], ground: "TERMS", personal_details: { parts: ["QUESTION"] } };
    case "UNSURE": return { ...base, outcome: "UNSURE", parts: ["ARGUMENTS"], ground: "TERMS" };
    case "UNSURE_PERSONAL": return { ...base, outcome: "UNSURE", parts: ["QUESTION"], ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION"] } };
    default: return null;
  }
}

/** The publish route's answer for this setting: its status and body (a published answer names the page `publicRef`). */
export function publishAnswer(outcome: PublishOutcome, publicRef: string): Readonly<{ status: number; body: Record<string, unknown> }> {
  const statement = statementOf(outcome);
  if (statement !== null) return { status: 409, body: { error: "PUBLICATION_CONTENT_REFUSED", message: REFUSED_MESSAGE, statement } };
  switch (outcome) {
    case "APPROVAL": return { status: 409, body: { error: "PUBLICATION_APPROVAL_REQUIRED", message: "PUBLICATION_APPROVAL_REQUIRED" } };
    case "UNAVAILABLE": return { status: 503, body: { error: "PUBLICATION_CHECK_UNAVAILABLE", message: "PUBLICATION_CHECK_UNAVAILABLE" } };
    case "REMOVED": return { status: 410, body: { error: "DEBATE_REMOVED_BY_CHECK", message: "DEBATE_REMOVED_BY_CHECK" } };
    case "LIMIT": return { status: 429, body: { error: "ADMISSION_RATE_LIMITED", message: "ADMISSION_RATE_LIMITED" } };
    default: return { status: 200, body: { state: "PUBLISHED", public_ref: publicRef } };
  }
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
