/**
 * The name of the API's refusal of a question that reads as a person in crisis (`POST /v1/asks`, see crisis.ts).
 *
 * In a file of its own, with no imports: a page that only shows the help screen reads this name, and a file that reads
 * it must not bring the check's lists in 35 languages with it (phone loading, 7 Dec 2026).
 */
export const CRISIS_SUPPORT_OFFERED = "CRISIS_SUPPORT_OFFERED" as const;
