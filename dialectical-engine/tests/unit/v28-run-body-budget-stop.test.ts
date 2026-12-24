import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  RUN_LEVEL_SPEND_STOP_CODES,
  TypedDomainError,
  isRunLevelSpendStop
} from "@debateai/kernel";
import { PanelMemberFailure, runJudgePanel } from "@debateai/judgement";
import {
  ENVELOPE_STOP_CODES,
  ENVELOPE_STOP_REASONS,
  envelopeStopKind,
  envelopeStopPendingAttempts,
  expansionPhaseStop,
  reviewFailureOutcome,
  unreviewedPointWords
} from "../../apps/runner/src/index.js";

/**
 * REVIEW ROUND 2, C1 — THE MONEY STOP MUST REACH THE RULED TERMINAL FROM
 * ANYWHERE IN THE RUN BODY, NOT ONLY FROM THE SERVE LEG.
 *
 * The first round wired `envelopeStopKind` into exactly one catch: the try
 * around `runServeGateChain`. Nothing catches between the expansion phase and
 * that try, so a money refusal raised while authoring, expanding, reviewing or
 * composing travelled all the way to the task boundary and became a FAILED work
 * item — nothing kept, nothing served. With the temporary ceiling at 0.25 USD
 * against a 114-call debate that is not an edge case: the ceiling is reached in
 * the first handful of calls, which is always deep in expansion.
 *
 * THE SHAPE OF THE FIX. The envelope terminal cannot be built during expansion —
 * it needs the propagation, the served root and the fact bundle, none of which
 * exist yet — so a money refusal there cannot be turned into a terminal ON THE
 * SPOT. What it must do instead is STOP THE PHASE gracefully and let the run
 * carry on to the point where the terminal CAN be built: the envelope evaluation
 * that already stands in front of the serve chain. The two decisions below are
 * that "stop the phase" rule, named so they can be tested rather than inferred
 * from the shape of a 5 600-line method.
 *
 * WHAT THIS FILE DOES NOT PROVE: that the three loops actually call them. That
 * is a run-through-the-whole-body property and belongs to the database-backed
 * suite; it is named as an open item in the report.
 *
 * ENGINE MONEY RULE (spec §14.4.1), TASK M2. The phase stop is unchanged; what
 * the serve gate does with it is not. The stop used to FORCE the components-only
 * envelope terminal there, so the answer-writer was never called. Now it stops
 * the ARGUING only: the run goes on to write its answer with the tree it has,
 * and the stop stays on the answer's record. And the attempt ceiling, which used
 * to travel out of every phase and FAIL the run, is a phase stop too (the
 * controller's ruling R10: all three are cost guards, not broken machinery).
 * The serve-side half is `tests/unit/m2-body-stop-serves.test.ts`.
 */
describe("C1 — a money stop halts the phase instead of failing the run", () => {
  it("names a money refusal and a usage refusal as phase stops", () => {
    expect(expansionPhaseStop(new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", "x")))
      .toBe("MONEY");
    expect(expansionPhaseStop(new TypedDomainError("PROVIDER_USAGE_UNREPORTED", "x")))
      .toBe("USAGE");
  });

  it("stops the phase on the ATTEMPT ceiling too (Task M2), instead of failing the run", () => {
    // Before M2 this was `null`: the attempt ceiling propagated from every
    // phase and the run was FAILED with nothing served. The owner's rule is
    // that a cost bound never costs the person their answer, and the attempt
    // ceiling is a cost bound by count, so it now stops the arguing like money.
    expect(expansionPhaseStop(new TypedDomainError("RUN_COST_ENVELOPE_EXHAUSTED", "x")))
      .toBe("ATTEMPTS");
  });

  it("lets every real failure travel", () => {
    expect(expansionPhaseStop(new TypedDomainError("PROVIDER_CALL_FAILED", "x"))).toBeNull();
    expect(expansionPhaseStop(new TypeError("boom"))).toBeNull();
    expect(expansionPhaseStop(undefined)).toBeNull();
  });
});

/**
 * C1, second half — the node-review catch REWROTE a money refusal.
 *
 * Its rethrow list carried `RUN_COST_ENVELOPE_EXHAUSTED` and
 * `CALL_BUDGET_EXHAUSTED` but not the money code, so a refusal raised during a
 * review came out as `NODE_REVIEW_UNAVAILABLE` — a diagnostic naming the wrong
 * cause, and one that no envelope path can recognise.
 */
describe("C1 — the node-review catch tells three outcomes apart", () => {
  it("stops the review phase on a money or usage refusal", () => {
    expect(reviewFailureOutcome(new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", "x")))
      .toEqual({ kind: "BUDGET_STOP", stop: "MONEY" });
    expect(reviewFailureOutcome(new TypedDomainError("PROVIDER_USAGE_UNREPORTED", "x")))
      .toEqual({ kind: "BUDGET_STOP", stop: "USAGE" });
  });

  it("rethrows what it always rethrew, untouched", () => {
    for (const code of ["PRIVATE_CONTENT_ERASED", "CALL_BUDGET_EXHAUSTED", "PRODUCER_GRADING_FORBIDDEN"]) {
      expect(reviewFailureOutcome(new TypedDomainError(code, "x"))).toEqual({ kind: "RETHROW" });
    }
  });

  it("stops reviewing on the attempt ceiling (Task M2) instead of rethrowing it", () => {
    // Before M2 `RUN_COST_ENVELOPE_EXHAUSTED` was in the rethrow list, so a
    // review refused by the attempt ceiling FAILED the run. It is a budget stop
    // now, recorded the same way a money stop in a review is.
    expect(reviewFailureOutcome(new TypedDomainError("RUN_COST_ENVELOPE_EXHAUSTED", "x")))
      .toEqual({ kind: "BUDGET_STOP", stop: "ATTEMPTS" });
  });

  it("still reports a genuine review failure as review-unavailable", () => {
    expect(reviewFailureOutcome(new TypedDomainError("PROVIDER_CALL_FAILED", "x")))
      .toEqual({ kind: "UNAVAILABLE" });
    expect(reviewFailureOutcome(new TypeError("boom"))).toEqual({ kind: "UNAVAILABLE" });
  });

  /**
   * A point whose every other reviewer's reply was refused after every repair (or whose next reviewer found the site's allowance
   * spent by those replies) used to fail the debate (NODE_REVIEW_UNAVAILABLE), where a reviewer that could not be reached left the
   * point unreviewed, disclosed, and the debate went on. Those replies now take that path; every stop still leaves first, as it
   * arrived. tests/integration/review-reply-refused.test.ts argues it end to end.
   */
  // A point given up over its reviewers' refused replies was disclosed with the outage's words, "transport exhausted" and "did not
  // land", which says the reviewers could not be reached. Its own words say their replies could not be used; the outage keeps its words.
  it("a point given up over refused review replies is never said to have had its reviewers unreachable; an outage keeps its words", () => {
    const outage = unreviewedPointWords(undefined);
    expect(outage).toEqual({
      hiddenReason: "Cross-maker review transport exhausted; disclosed as unjudged and excluded from the served number",
      derivedReason: "This node's own cross-house review did not land; it serves on the authority of its judged arguments, not on its own unreviewed assertion",
      liftPath: "Restore a valid cross-maker review"
    });
    const refused = unreviewedPointWords("CONTENT_REFUSED");
    for (const words of [refused.hiddenReason, refused.derivedReason]) {
      expect(words).toContain("replies could not be used after every repair");
      expect(words).not.toMatch(/transport|did not land|unreachable|could not be reached/u);
    }
    // The rest of each sentence is the outage's: unjudged and excluded (class H), standing on its judged arguments (class D).
    expect(refused.hiddenReason.endsWith("; disclosed as unjudged and excluded from the served number")).toBe(true);
    expect(refused.derivedReason.endsWith("; it serves on the authority of its judged arguments, not on its own unreviewed assertion")).toBe(true);
    expect(refused.liftPath).toBe(outage.liftPath);
  });

  it("a review every other reviewer refused is given up as an unreachable one; the stops leave first, as they arrived", () => {
    const source = readFileSync(new URL("../../apps/runner/src/index.ts", import.meta.url), "utf8");
    const between = (start: string, end: string): string => {
      const from = source.indexOf(start);
      const to = source.indexOf(end, from + start.length);
      expect(from).toBeGreaterThanOrEqual(0);
      expect(to).toBeGreaterThan(from);
      return source.slice(from, to);
    };
    const reviewCatch = between("if (allowanceSpentByRefusedReply(authoredNode, error)) ", "/** Records one node's landed review");
    expect(reviewCatch.startsWith("if (allowanceSpentByRefusedReply(authoredNode, error)) return reviewGivenUp(authoredNode);")).toBe(true);
    // A copy claiming the run again whose reviewer was refused unsent at an allowance its refused replies spent hands the point on
    // before any stop is read; then the stops in their order: the keep-alive's and the lane's (RETHROW), the spend stops
    // (BUDGET_STOP), then a refused reply.
    const order = ["const refusedEarlier = await refusedInAnEarlierCopy(authoredNode, error, asked.member);",
      "if (refusedEarlier !== null) return refusedEarlier;",
      "const outcome = reviewFailureOutcome(error);", "if (outcome.kind === \"RETHROW\") throw error;",
      "if (outcome.kind === \"BUDGET_STOP\") {",
      "if (error instanceof NodeReviewContentRefusedError) return afterRefusedReview(authoredNode, error, asked.member ?? reviewer.seat.main);",
      "throw reviewUnavailable(authoredNode);"];
    let cursor = 0;
    for (const line of order) {
      const index = reviewCatch.indexOf(line, cursor);
      expect([line, index >= cursor]).toEqual([line, true]);
      cursor = index + line.length;
    }
    // The choice of a reviewer for a point every other reviewer refused gives it up too, in both review passes.
    expect(source).toContain("if (reviewerCandidates.length === 0 && refusedReviewers.has(authoredNode.nodeId)) return { kind: \"REFUSED_BY_EVERY_REVIEWER\" };");
    expect(source).toContain("const outcome = await callReview(authoredNode, chosen.kind === \"REVIEW\" ? chosen.reviewer : chosen.kind);");
    expect(source).toContain("if (chosen.kind === \"REFUSED_BY_EVERY_REVIEWER\") return chosen.kind;");
    expect(source).toContain("if (reviewer === \"REFUSED_BY_EVERY_REVIEWER\") return reviewGivenUp(authoredNode);");
    // Given up as a halted review is: its halt recorded, a FAILED outcome naming the refused reply's row, the node hidden; with no
    // run-death policy, today's failure, as a reviewer that cannot be reached fails there.
    const givenUp = between("const reviewGivenUp = async (", "/** How one node's review call ended");
    expect(givenUp).toContain("if (policy === undefined || (refused === undefined && !oneCompany)) throw reviewUnavailable(authoredNode);");
    expect(givenUp).toContain("state: \"REVIEW_HALTED\",");
    expect(givenUp).toContain("lastLedgerEntryRef: refused.ledgerEntryRef, haltedBy: \"CONTENT_REFUSED\" as const");
    expect(givenUp).toContain("return { kind: \"HIDDEN\", record };");
    // Only a site whose allowance that reviewer's refused replies spent: every attempt of its own there a refused reply.
    const earlier = between("const refusedInAnEarlierCopy = async (", "/** How one node's review call ended");
    expect(earlier).toContain("if (!(error instanceof TypedDomainError && error.code === \"CALL_BUDGET_EXHAUSTED\") || member === null) return null;");
    expect(earlier).toContain("if (spent.refusedReplies === 0 || spent.refusedReplies !== spent.attempts || spent.latestRefusedLedgerEntryRef === null) return null;");
    expect(earlier).toContain("return offeredToAnotherReviewer(authoredNode, member) ? { kind: \"GIVEN_BACK\" } : reviewGivenUp(authoredNode);");
    // Its disclosure is built from the halt's own record, so a review given up over refused replies gets its own words.
    expect(source).toContain("...unreviewedPointWords(record.haltedBy)");
    // A refused reply goes to another reviewer while one may take it; only then is the review given up.
    expect(givenUp).toContain("return offeredToAnotherReviewer(authoredNode, refusedReviewer) ? { kind: \"GIVEN_BACK\" } : reviewGivenUp(authoredNode);");
  });
});

/**
 * RULING R2 — a hosted vendor that reports no usage is a VENDOR OR CONFIGURATION
 * fault, not the asker's. The run therefore ends the same clean way a money stop
 * ends, keeping what it produced: since Task M2 that means it stops arguing and
 * still writes its answer (on an answer-writing call it is still the
 * components-only envelope terminal). The typed code stays the diagnostic, so
 * the condition-mark record still names the real cause and the operator is not
 * told they ran out of money when they did not.
 */
describe("R2 — an unbillable vendor ends the run cleanly, under its own name", () => {
  it("is an envelope stop of its own kind", () => {
    expect(envelopeStopKind(new TypedDomainError("PROVIDER_USAGE_UNREPORTED", "x")))
      .toBe("USAGE");
  });

  it("keeps the other two kinds distinct", () => {
    expect(envelopeStopKind(new TypedDomainError("RUN_COST_ENVELOPE_EXHAUSTED", "x")))
      .toBe("ATTEMPTS");
    expect(envelopeStopKind(new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", "x")))
      .toBe("MONEY");
  });

  it("still lets a real failure travel", () => {
    expect(envelopeStopKind(new TypedDomainError("PROVIDER_CALL_FAILED", "x"))).toBeNull();
  });
});

/**
 * RE-REVIEW C2(b) — THE PANEL PATH ERASED THE REFUSAL.
 *
 * `PanelJudge.assess` rewrites every non-Provider error into
 * `PanelMemberFailure("PROVIDER_ERROR")`, and `runJudgePanel` swallows that into
 * a MEMBER_FAILED note and carries on to the next member. So a money stop was
 * misattributed as a transport fault, the loop kept going, and a USAGE stop only
 * fired after another call had already been made and billed.
 *
 * A run-level spend stop is not a member's problem: it is the RUN's, and it must
 * travel untouched through both.
 */
describe("C2(b) — a run-level spend stop is never a panel member failure", () => {
  it("names the five run-level stops, the attempt ceiling (Task M2) and a person's allowance (B9) included, and nothing else", () => {
    expect([...RUN_LEVEL_SPEND_STOP_CODES].sort()).toEqual([
      "DAILY_COST_ENVELOPE_REACHED",
      "PERSON_ALLOWANCE_REACHED",
      "PROVIDER_USAGE_UNREPORTED",
      "RUN_COST_ENVELOPE_EXHAUSTED",
      "RUN_COST_ENVELOPE_MONEY_REACHED"
    ]);
    for (const code of RUN_LEVEL_SPEND_STOP_CODES) {
      expect(isRunLevelSpendStop(new TypedDomainError(code, "x"))).toBe(true);
    }
    // Before Task M2 the ATTEMPT ceiling was deliberately NOT in this set: a
    // panel member refused by it was noted as a PROVIDER_ERROR member failure.
    // M2 made it a run-body stop like money, so the panel lets it travel like
    // money — the four codes are exactly the four kinds the runner stops the
    // arguing on (`ENVELOPE_STOP_CODES`).
    expect([...RUN_LEVEL_SPEND_STOP_CODES].sort()).toEqual(Object.keys(ENVELOPE_STOP_CODES).sort());
    expect(isRunLevelSpendStop(new TypedDomainError("PROVIDER_CALL_FAILED", "x"))).toBe(false);
    expect(isRunLevelSpendStop(new TypeError("boom"))).toBe(false);
  });

  it("rethrows a run-level stop out of runJudgePanel instead of noting it", async () => {
    const reached: string[] = [];
    await expect(runJudgePanel({
      artifactProducerRef: "actor:author",
      primary: { judgementRef: "j0", assessment: {} as never, memberRole: "primary" },
      members: [
        {
          memberRole: "panel-1", actorRef: "actor:one", contractHash: "c1",
          judge: async () => {
            reached.push("panel-1");
            throw new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", "spent");
          }
        },
        {
          memberRole: "panel-2", actorRef: "actor:two", contractHash: "c2",
          judge: async () => { reached.push("panel-2"); return { judgementRef: "j2", assessment: {} as never }; }
        }
      ]
    })).rejects.toThrowError(
      expect.objectContaining({ code: "RUN_COST_ENVELOPE_MONEY_REACHED" })
    );

    // And it stops the panel where it stood: the second member is never called,
    // which is the whole point — every further member is another billed call.
    expect(reached).toEqual(["panel-1"]);
  });

  it("asked together (parallel calls, askTogether), still rethrows the stop as itself, never as a note", async () => {
    const reached: string[] = [];
    await expect(runJudgePanel({
      artifactProducerRef: "actor:author",
      primary: { judgementRef: "j0", assessment: {} as never, memberRole: "primary" },
      askTogether: true,
      members: [
        {
          memberRole: "panel-1", actorRef: "actor:one", contractHash: "c1",
          judge: async () => {
            reached.push("panel-1");
            throw new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", "spent");
          }
        },
        {
          memberRole: "panel-2", actorRef: "actor:two", contractHash: "c2",
          judge: async () => { reached.push("panel-2"); return { judgementRef: "j2", assessment: {} as never }; }
        }
      ]
    })).rejects.toThrowError(
      expect.objectContaining({ code: "RUN_COST_ENVELOPE_MONEY_REACHED" })
    );

    // Parallel calls (spec 2026-10-12 §2.3, owner ruling O6): the members are
    // asked together, so the second member was already asked when the stop
    // arrived; the stop still leaves the panel as itself, never as a note.
    expect(reached).toEqual(["panel-1", "panel-2"]);
  });

  it("still records an ordinary member failure as a note", async () => {
    const panel = await runJudgePanel({
      artifactProducerRef: "actor:author",
      primary: { judgementRef: "j0", assessment: {} as never, memberRole: "primary" },
      members: [{
        memberRole: "panel-1", actorRef: "actor:one", contractHash: "c1",
        judge: async () => { throw new PanelMemberFailure("TIMEOUT", "slow"); }
      }]
    });

    expect(panel.notes).toHaveLength(1);
    expect(panel.notes[0]).toMatchObject({ kind: "MEMBER_FAILED", failureKind: "TIMEOUT" });
  });
});

/**
 * RE-REVIEW C3 — THE SERVE LEG ASKED THE ATTEMPT QUESTION FOR A USAGE STOP.
 *
 * Round 2 branched on `stop === "MONEY"`, so a USAGE stop fell to
 * `evaluateEnvelope(1)` — "does one more ATTEMPT fit?" — which for a run with
 * attempts to spare answers WITHIN, and the catch then rethrew. R2's whole point
 * was that such a run ends cleanly keeping its work; it did not.
 *
 * Only the ATTEMPT stop asks the attempt question. Every other stop forces the
 * hard stop on its own footing, because a run can have dozens of attempts left
 * and still be unable to pay for, or bill, a single one.
 */
describe("C3 — which question each stop asks of the envelope", () => {
  it("asks the attempt question only for the attempt ceiling", () => {
    expect(envelopeStopPendingAttempts("ATTEMPTS"))
      .toEqual({ pendingModelAttempts: 1, forceHardStop: false });
  });

  it("forces the hard stop for money, for an unbillable vendor and for a spent day alike", () => {
    for (const stop of ["MONEY", "USAGE", "DAILY"] as const) {
      expect(envelopeStopPendingAttempts(stop))
        .toEqual({ pendingModelAttempts: 0, forceHardStop: true });
    }
  });
});

/**
 * ROUND 4, RULING R-C — A DAILY STOP IS ITS OWN KIND, WITH ITS OWN REASON.
 *
 * Round 3 listed `DAILY_COST_ENVELOPE_REACHED` under the kind `MONEY`, so a
 * daily stop raised mid-run — a dead path today, which is why nothing caught it
 * — would have minted a record whose reason is `RUN_COST_ENVELOPE_MONEY_REACHED`
 * and sent the operator to raise the per-run ceiling when the DAY was spent.
 * The kind and the reason are now a bijection with the code, checked as one.
 */
describe("R-C — every stop kind lifts as itself", () => {
  it("maps the daily code to its own kind", () => {
    expect(envelopeStopKind(new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "x"))).toBe("DAILY");
    expect(ENVELOPE_STOP_CODES.DAILY_COST_ENVELOPE_REACHED).not.toBe(ENVELOPE_STOP_CODES.RUN_COST_ENVELOPE_MONEY_REACHED);
  });

  it("each code's kind carries that code back as its reason — never another ceiling's", () => {
    const kinds = Object.values(ENVELOPE_STOP_CODES);
    expect(new Set(kinds).size).toBe(kinds.length);
    for (const [code, kind] of Object.entries(ENVELOPE_STOP_CODES)) {
      expect(ENVELOPE_STOP_REASONS[kind], `reason for ${kind}`).toBe(code);
    }
    expect(Object.keys(ENVELOPE_STOP_REASONS).sort()).toEqual([...kinds].sort());
  });

  it("stops the phase on a daily refusal too, so the run keeps its work", () => {
    expect(expansionPhaseStop(new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "x"))).toBe("DAILY");
    expect(reviewFailureOutcome(new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "x")))
      .toEqual({ kind: "BUDGET_STOP", stop: "DAILY" });
  });
});
