import { MIMO } from "./preview-debate-harness.js";
import type { GateOverride, GateRequest } from "./preview-gate-stubs.js";
import { reviewArtifact, withRequestDerivedBearings } from "./reviewBearings.js";

/** The other company whose AI checks here, as the ledger names it. */
export const OTHER_COMPANY = "Xiaomi";

/**
 * Who checks the points of a one-company debate, and with what end: every check agrees, by the company's own AI (OWN), by another
 * company's (ANOTHER), by the one and the other (BOTH: another company's AI is named for the first checks only, so the answers are the
 * company's), or no check can be had (NOBODY: every reply is refused). The runner's own reviews make them: `before` answers them, and
 * `otherCheckers` is what the runner is told of the other companies' AIs.
 */
export function pointChecks(who: "OWN" | "ANOTHER" | "BOTH" | "NOBODY") {
  let byAnother = 0;
  return {
    before: (request: GateRequest, chat: string): GateOverride | null => {
      if (request.kind !== "REVIEW") return null;
      if (request.model === MIMO) byAnother += 1;
      return { content: who === "NOBODY" ? "not a review" : withRequestDerivedBearings(reviewArtifact("agree", ["It holds."]), chat) };
    },
    otherCheckers: () => who === "ANOTHER" || (who === "BOTH" && byAnother < 2)
      ? [{ providerRef: "preview:mimo-v2-6-pro", maker: OTHER_COMPANY, model: MIMO }] : []
  };
}
