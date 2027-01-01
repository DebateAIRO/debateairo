import { TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE, TEXT_NOT_IN_QUESTION_LANGUAGE } from "@debateai/kernel";
import { REPORT_REPLY_ISSUES } from "./investigation-report.js";

/**
 * WHO PAYS FOR A REFUSED REPLY OF AN END GAME. When an AI wrote a whole reply with a text in it and a rule of our own reader refused it, the
 * fault is ours and the site pays. An empty or a cut-off reply, one that is no reply in our form at all, and one in another language than the
 * question are the AI's fault: the person pays, as for every other call.
 *
 * Each code a refusal can name has its payer here (tests/unit/end-game-payer.test.ts asks for each). One that is not here is the person's:
 * nothing has shown that such a refusal is our fault.
 */
export type RefusalPayer = "SITE" | "PERSON";
export const END_GAME_REFUSAL_PAYERS: Readonly<Record<string, RefusalPayer>> = Object.freeze({
  // The shape our form asks for: the schema library's own codes, and the code of the form's own rules.
  invalid_type: "SITE", too_big: "SITE", too_small: "SITE", invalid_format: "SITE", not_multiple_of: "SITE", unrecognized_keys: "SITE", invalid_union: "SITE",
  invalid_key: "SITE", invalid_element: "SITE", invalid_value: "SITE", custom: "SITE", SCHEMA_FAILED: "SITE",
  // What our rules allow in a text.
  [REPORT_REPLY_ISSUES.unknownRef]: "SITE", [REPORT_REPLY_ISSUES.refInProse]: "SITE", [TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE]: "SITE",
  [TEXT_NOT_IN_QUESTION_LANGUAGE]: "PERSON", PARSE_FAILED: "PERSON"
});

/** `codes`: every rule the reply broke. `holdsText`: whether any member of it holds a text; `isWhole`: it was not cut off. */
export function refusalPayerOf(refused: Readonly<{ codes: readonly string[]; holdsText: boolean; isWhole: boolean }>): RefusalPayer {
  const isOurs = refused.isWhole && refused.holdsText && refused.codes.length > 0
    && refused.codes.every((code) => END_GAME_REFUSAL_PAYERS[code] === "SITE");
  return isOurs ? "SITE" : "PERSON";
}
