import type { QuestionCheckOutcome } from "./contract.js";
import { CRISIS_SUPPORT_OFFERED, type QuestionCheckTypedText } from "@debateai/contract";
import { exhaustive } from "@debateai/kernel";
import type { CheckBill } from "../check-charge.js";
import type { TypedTextsForCheck } from "./typed-texts.js";

/**
 * How one ask is judged: whether its typed text will be public (the subjects judged only then are given to the judge too), and, for a
 * dig on a public debate, its typed texts apart from the texts the person did not write (./typed-texts.ts): the judge is then given
 * those instead of the question line, and names the typed texts it finds details in. `bill`: the person's quota its calls count on once the
 * text has passed (../check-charge.ts); absent when nobody is signed in, and the calls are the site's.
 */
export type QuestionCheckAsk = Readonly<{ textGoesPublic?: boolean; typed?: TypedTextsForCheck; bill?: CheckBill }>;

/** V, 2026-10-28: the check answers and keeps nothing; there is no keep step. */
export interface AskQuestionCheck {
  check(questionLine: string, ask?: QuestionCheckAsk): Promise<QuestionCheckOutcome>;
}

/** The same outcome without the judge's offered wording: for a refusal whose text's first part is not where the page can put it back. */
export function withoutAlternative(outcome: QuestionCheckOutcome): QuestionCheckOutcome {
  if (outcome.outcome !== "REFUSE" || outcome.alternative === undefined) return outcome;
  const { alternative: _alternative, ...rest } = outcome;
  void _alternative;
  return rest;
}

/**
 * The route's answer for an outcome. `typedTexts`: for a dig on a public debate refused text by text, each place the details were found
 * in, as the page names its boxes, with its rewrite; it rides the refusal only when there is at least one.
 */
export function answerForOutcome(outcome: QuestionCheckOutcome, country: string | null, typedTexts: readonly QuestionCheckTypedText[] = []):
  Readonly<{ status: 422 | 503; body: Readonly<Record<string, string | boolean | null | readonly QuestionCheckTypedText[]>> }> | null {
  switch (outcome.outcome) {
    case "PASS": return null;
    case "CRISIS": return {
      status: 422,
      body: { error: CRISIS_SUPPORT_OFFERED, message: CRISIS_SUPPORT_OFFERED, country }
    };
    case "REFUSE": return {
      status: 422,
      body: { error: "QUESTION_NOT_STARTED", message: "QUESTION_NOT_STARTED", kind: outcome.kind, screen: outcome.screen,
        emergency_number: outcome.emergencyNumber, ...(outcome.alternative === undefined ? {} : { alternative: outcome.alternative }),
        ...(typedTexts.length === 0 ? {} : { typed_texts: typedTexts }) }
    };
    case "UNAVAILABLE": return {
      status: 503,
      body: { error: "QUESTION_CHECK_UNAVAILABLE", message: "QUESTION_CHECK_UNAVAILABLE" }
    };
    default: return exhaustive(outcome);
  }
}
