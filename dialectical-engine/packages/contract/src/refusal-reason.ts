import { z } from "zod";

/**
 * Why an automated check kept something of a person's off a public page, as that person alone is told it (migration 0206): the grounds
 * the check named and whether it only could not confirm. Codes only: never the text it judged, never a quote of it.
 *  - PERSONAL_DATA  details that could identify a person (the publication check's rule 3, or the dig check's PERSONAL).
 *  - CONTENT        the content rules (the publication check's rules 1 and 2, or the dig check's CONTENT).
 *  - OFF_TOPIC      not about the debate's subject (the dig check's OFF_TOPIC; the publication check never names it).
 * `unsure`: the check could not confirm (an UNSURE record, or the dig check's UNSURE); its grounds are what it could not confirm, and none
 * means it named no rule. A refusal whose codes are not known (a record that is not there) is sent with no reason at all.
 */
export const PUBLIC_REFUSAL_GROUNDS = ["PERSONAL_DATA", "CONTENT", "OFF_TOPIC"] as const;
export const PublicRefusalGroundSchema = z.enum(PUBLIC_REFUSAL_GROUNDS);
export type PublicRefusalGround = z.infer<typeof PublicRefusalGroundSchema>;
export const PublicRefusalReasonSchema = z.object({
  grounds: z.array(PublicRefusalGroundSchema).max(PUBLIC_REFUSAL_GROUNDS.length)
    .refine((grounds) => new Set(grounds).size === grounds.length, { message: "each ground once" }),
  unsure: z.boolean()
}).strict();
export type PublicRefusalReason = z.infer<typeof PublicRefusalReasonSchema>;
