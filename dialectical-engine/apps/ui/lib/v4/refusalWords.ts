import type { PublicRefusalReason } from "@debateai/contract";

/*
 * Migration 0206: why an automated check kept something of the person's off a public page, in the words the person reads. The server sends
 * the check's codes only (never the text it judged); this picks the one phrase ("the check found details that could identify a person") that
 * every line saying it fills in, so the Free debate's mark, a dig's note and a report's line say it the same way. With no reason known, the
 * phrase is the one the site said before ("it did not pass the check").
 */

export type RefusalWhyKey =
  | "v4.refusal.why.PERSONAL_DATA" | "v4.refusal.why.CONTENT" | "v4.refusal.why.OFF_TOPIC" | "v4.refusal.why.MIXED"
  | "v4.refusal.why.EITHER_PERSONAL_DATA" | "v4.refusal.why.EITHER_CONTENT" | "v4.refusal.why.EITHER_MIXED"
  | "v4.refusal.why.UNSURE" | "v4.refusal.why.UNSURE_PERSONAL_DATA" | "v4.refusal.why.UNSURE_CONTENT" | "v4.refusal.why.UNSURE_MIXED"
  | "v4.refusal.why.UNKNOWN";

/**
 * The phrase for a reason, which never claims more than the check's codes hold: "found" only for the dig check's own refusal, "refused or
 * could not confirm" where a refusal may have mixed refused and doubted grounds, "could not confirm" for a doubt alone. Personal details
 * and the content rules together are one phrase.
 */
export function refusalWhyKey(reason: PublicRefusalReason | undefined): RefusalWhyKey {
  if (reason === undefined) return "v4.refusal.why.UNKNOWN";
  const personal = reason.grounds.includes("PERSONAL_DATA");
  const content = reason.grounds.includes("CONTENT");
  const both = personal && content;
  switch (reason.certainty) {
    case "DOUBTED":
      return both ? "v4.refusal.why.UNSURE_MIXED" : personal ? "v4.refusal.why.UNSURE_PERSONAL_DATA" : content ? "v4.refusal.why.UNSURE_CONTENT" : "v4.refusal.why.UNSURE";
    case "REFUSED_OR_DOUBTED":
      return both ? "v4.refusal.why.EITHER_MIXED" : personal ? "v4.refusal.why.EITHER_PERSONAL_DATA" : content ? "v4.refusal.why.EITHER_CONTENT" : "v4.refusal.why.UNKNOWN";
    case "REFUSED":
      if (both) return "v4.refusal.why.MIXED";
      if (personal) return "v4.refusal.why.PERSONAL_DATA";
      if (content) return "v4.refusal.why.CONTENT";
      return reason.grounds.includes("OFF_TOPIC") ? "v4.refusal.why.OFF_TOPIC" : "v4.refusal.why.UNKNOWN";
    default:
      return "v4.refusal.why.UNKNOWN";
  }
}
