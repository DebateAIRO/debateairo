import type { PublicRefusalReason } from "@debateai/contract";

/*
 * Migration 0206: why an automated check kept something of the person's off a public page, in the words the person reads. The server sends
 * the check's codes only (never the text it judged); this picks the one phrase ("the check found details that could identify a person") that
 * every line saying it fills in, so the Free debate's mark, a dig's note and a report's line say it the same way. With no reason known, the
 * phrase is the one the site said before ("it did not pass the check").
 */

export type RefusalWhyKey =
  | "v4.refusal.why.PERSONAL_DATA" | "v4.refusal.why.CONTENT" | "v4.refusal.why.OFF_TOPIC" | "v4.refusal.why.MIXED"
  | "v4.refusal.why.UNSURE" | "v4.refusal.why.UNSURE_PERSONAL_DATA" | "v4.refusal.why.UNSURE_CONTENT" | "v4.refusal.why.UNSURE_MIXED"
  | "v4.refusal.why.UNKNOWN";

/** The phrase for a reason. Personal details and the content rules together are one phrase; a doubt says what it could not confirm. */
export function refusalWhyKey(reason: PublicRefusalReason | undefined): RefusalWhyKey {
  if (reason === undefined) return "v4.refusal.why.UNKNOWN";
  const personal = reason.grounds.includes("PERSONAL_DATA");
  const content = reason.grounds.includes("CONTENT");
  if (reason.unsure) {
    if (personal && content) return "v4.refusal.why.UNSURE_MIXED";
    if (personal) return "v4.refusal.why.UNSURE_PERSONAL_DATA";
    if (content) return "v4.refusal.why.UNSURE_CONTENT";
    return "v4.refusal.why.UNSURE";
  }
  if (personal && content) return "v4.refusal.why.MIXED";
  if (personal) return "v4.refusal.why.PERSONAL_DATA";
  if (content) return "v4.refusal.why.CONTENT";
  if (reason.grounds.includes("OFF_TOPIC")) return "v4.refusal.why.OFF_TOPIC";
  return "v4.refusal.why.UNKNOWN";
}
