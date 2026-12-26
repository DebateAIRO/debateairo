import { describe, expect, it } from "vitest";
import type { MakerLineage, StoryBody } from "@debateai/contract";
import { TypedDomainError, backupCheckerCallSiteKey } from "@debateai/kernel";
import { ProviderCallFailedError, ProviderContentUnacceptedError } from "@debateai/providers";
import {
  STORY_NOT_CHECKED_RESERVATION,
  StoryCheckNeverAsked,
  runStoryLoop,
  storyBackupCheckerOf,
  storyCallSiteKey,
  storyCheckNeverAsked,
  storyCheckerWatch,
  type StoryCallRecord,
  type StoryCheckerVerdict,
  type StoryLoopDependencies
} from "@debateai/story";

/**
 * Verdict story, Task 4 — the write-and-check loop (spec §6), driven by
 * in-memory doubles that record every request the loop really made.
 */

const WRITER_LINEAGE: MakerLineage = Object.freeze({
  maker: "maker:storyteller", model_id: "model:storyteller", transport: "openai-compatible-http", provider_ref: "provider:storyteller"
});
const CHECKER_LINEAGE: MakerLineage = Object.freeze({
  maker: "maker:checker", model_id: "model:checker", transport: "openai-compatible-http", provider_ref: "provider:checker"
});

function storyFor(round: number): StoryBody {
  return {
    shape_id: "general",
    short: {
      headline: `Draft ${String(round)}`,
      summary: "Our reading of your question, and the answer.",
      confidence: "Fairly sure, if ridership holds.",
      paths: [{ position_ref: "P1", fate: "HELD_UP", line: "It held up.", node_refs: ["P1"] }],
      change: { text: "A ridership count would change it.", node_refs: [] }
    },
    why: { reasons: [{ text: "Ridership decided it.", node_refs: [] }] },
    long: {
      sections: [1, 2, 3].map((index) => ({
        title: `Section ${String(index)}`,
        paragraphs: [{ text: `Paragraph ${String(index)}.`, node_refs: [] }]
      }))
    },
    reviewer_note: null
  };
}

const SATISFIED: StoryCheckerVerdict = Object.freeze({
  satisfied: true,
  objection: null,
  criteria: Object.freeze({
    faithful_to_material: true,
    agrees_with_label: true,
    fair_to_losing_paths: true,
    no_overstatement: true,
    citations_correct: true,
    reviewer_note_separate: true,
    goal_marked_as_reading: true,
    speaks_to_the_person: true
  })
});

function unsatisfied(objection: string): StoryCheckerVerdict {
  return Object.freeze({
    satisfied: false,
    objection,
    criteria: Object.freeze({ ...SATISFIED.criteria, agrees_with_label: false })
  });
}

/** A recording double: every request the loop sent, and a script for what each call does. */
function recorder(script: {
  readonly verdicts?: readonly StoryCheckerVerdict[];
  readonly writeFails?: (round: number) => unknown;
  readonly checkFails?: (round: number) => unknown;
}): {
  readonly deps: StoryLoopDependencies;
  readonly writes: { round: number; priorObjection: string | null; priorDraft: StoryBody | null }[];
  readonly checks: { round: number; candidate: StoryBody }[];
} {
  const writes: { round: number; priorObjection: string | null; priorDraft: StoryBody | null }[] = [];
  const checks: { round: number; candidate: StoryBody }[] = [];
  const verdicts = script.verdicts ?? [SATISFIED];
  return {
    writes,
    checks,
    deps: {
      writeStory: async (input) => {
        writes.push({ ...input });
        const failure = script.writeFails?.(input.round);
        if (failure !== undefined) throw failure;
        return {
          artifactRef: `artifact:storyteller:${String(input.round)}`,
          callSiteKey: storyCallSiteKey("STORYTELLER", input.round),
          lineage: WRITER_LINEAGE,
          body: storyFor(input.round)
        };
      },
      checkStory: async (input) => {
        checks.push({ ...input });
        const failure = script.checkFails?.(input.round);
        if (failure !== undefined) throw failure;
        return {
          artifactRef: `artifact:checker:${String(input.round)}`,
          callSiteKey: storyCallSiteKey("CHECKER", input.round),
          lineage: CHECKER_LINEAGE,
          verdict: verdicts[Math.min(checks.length - 1, verdicts.length - 1)]!
        };
      }
    }
  };
}

const contentRefused = (): ProviderContentUnacceptedError =>
  new ProviderContentUnacceptedError(2, "SCHEMA_FAILED", "[]", "artifact:refused", "ledger:refused");
const transportDied = (): ProviderCallFailedError =>
  new ProviderCallFailedError(new Error("socket hang up"), 2, "TIMED_OUT", "ledger:dead");

describe("verdict story — the call-site keys", () => {
  it("names the storyteller and the checker under the STORY: prefix, per round", () => {
    expect(storyCallSiteKey("STORYTELLER", 1)).toBe("STORY:STORYTELLER:1");
    expect(storyCallSiteKey("CHECKER", 2)).toBe("STORY:CHECKER:2");
  });
});

describe("verdict story — the loop's outcomes", () => {
  it("is READY when the checker is satisfied with the first draft", async () => {
    const double = recorder({});
    const outcome = await runStoryLoop({ maxRounds: 2 }, double.deps);
    expect(outcome).toEqual({
      outcome: "READY",
      body: storyFor(1),
      reservation: null,
      servedRound: 1,
      laterFailure: null,
      rounds: [{
        round: 1,
        writer: { artifactRef: "artifact:storyteller:1", callSiteKey: "STORY:STORYTELLER:1", lineage: WRITER_LINEAGE },
        checker: { artifactRef: "artifact:checker:1", callSiteKey: "STORY:CHECKER:1", lineage: CHECKER_LINEAGE },
        satisfied: true,
        objection: null
      }]
    });
    expect(double.writes).toEqual([{ round: 1, priorObjection: null, priorDraft: null }]);
    expect(double.checks).toEqual([{ round: 1, candidate: storyFor(1) }]);
  });

  it("repairs on a second draft carrying the checker's objection verbatim, then is READY", async () => {
    const objection = "The summary calls the answer settled; the label says it is not.";
    const double = recorder({ verdicts: [unsatisfied(objection), SATISFIED] });
    const outcome = await runStoryLoop({ maxRounds: 2 }, double.deps);
    expect(double.writes).toEqual([{ round: 1, priorObjection: null, priorDraft: null }, { round: 2, priorObjection: objection, priorDraft: null }]);
    expect(double.checks.map((check) => check.candidate)).toEqual([storyFor(1), storyFor(2)]);
    expect(outcome).toMatchObject({ outcome: "READY", body: storyFor(2), reservation: null, servedRound: 2, laterFailure: null });
    expect(outcome.rounds.map((round) => [round.round, round.satisfied, round.objection])).toEqual([
      [1, false, objection], [2, true, null]
    ]);
  });

  it("is READY_WITH_RESERVATION with the last draft and the last objection when the rounds run out", async () => {
    const double = recorder({ verdicts: [unsatisfied("First objection."), unsatisfied("Second objection.")] });
    const outcome = await runStoryLoop({ maxRounds: 2 }, double.deps);
    expect(outcome).toMatchObject({
      outcome: "READY_WITH_RESERVATION",
      body: storyFor(2),
      reservation: "Second objection.",
      // The rounds ran out: the last draft is served, and nothing failed.
      servedRound: 2,
      laterFailure: null
    });
    expect(outcome.rounds.map((round) => [round.round, round.satisfied, round.objection])).toEqual([
      [1, false, "First objection."], [2, false, "Second objection."]
    ]);
    expect(outcome.rounds.map((round) => round.checker)).toEqual([
      { artifactRef: "artifact:checker:1", callSiteKey: "STORY:CHECKER:1", lineage: CHECKER_LINEAGE },
      { artifactRef: "artifact:checker:2", callSiteKey: "STORY:CHECKER:2", lineage: CHECKER_LINEAGE }
    ]);
    expect(double.writes).toEqual([{ round: 1, priorObjection: null, priorDraft: null }, { round: 2, priorObjection: "First objection.", priorDraft: null }]);
  });

  it("stops after one round when one round is all it has", async () => {
    const double = recorder({ verdicts: [unsatisfied("Only objection.")] });
    const outcome = await runStoryLoop({ maxRounds: 1 }, double.deps);
    expect(outcome).toMatchObject({
      outcome: "READY_WITH_RESERVATION", body: storyFor(1), reservation: "Only objection.", servedRound: 1, laterFailure: null
    });
    expect(double.writes).toHaveLength(1);
  });

  it.each([0, Number.NaN, 1.5])("refuses %s rounds as a programming error, before any call", async (maxRounds) => {
    const double = recorder({});
    await expect(runStoryLoop({ maxRounds }, double.deps))
      .rejects.toMatchObject({ code: "STORY_LOOP_ROUNDS_INVALID" });
    expect(double.writes).toEqual([]);
  });
});

const writerRecord = (round: number): StoryCallRecord => ({
  artifactRef: `artifact:storyteller:${String(round)}`, callSiteKey: `STORY:STORYTELLER:${String(round)}`, lineage: WRITER_LINEAGE
});
const checkerRecord = (round: number): StoryCallRecord => ({
  artifactRef: `artifact:checker:${String(round)}`, callSiteKey: `STORY:CHECKER:${String(round)}`, lineage: CHECKER_LINEAGE
});

describe("verdict story — every failure is a FAILED outcome with a code and a cause, never a throw", () => {
  it.each([
    ["the storyteller's content is refused after its repairs", contentRefused,
      "STORY_WRITE_REJECTED", "PROVIDER_CONTENT_UNACCEPTED"],
    ["the storyteller's transport dies", transportDied, "STORY_TRANSPORT_DEATH", "PROVIDER_CALL_FAILED"],
    ["the story money envelope refuses the call",
      (): unknown => new TypedDomainError("STORY_COST_ENVELOPE_REACHED", "The story has spent its envelope"),
      "STORY_ENVELOPE_EXHAUSTED", "STORY_COST_ENVELOPE_REACHED"],
    ["the run money envelope's code arrives instead",
      (): unknown => new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", "The run has spent its envelope"),
      "STORY_ENVELOPE_EXHAUSTED", "RUN_COST_ENVELOPE_MONEY_REACHED"],
    ["the story attempt allowance is spent",
      (): unknown => new TypedDomainError("CALL_BUDGET_EXHAUSTED", "subject"), "STORY_ENVELOPE_EXHAUSTED", "CALL_BUDGET_EXHAUSTED"],
    // The day's money (the private preview's team pot answers with it mid-story) and an
    // owner's allowance window are money stops of the same kind: the envelope, not a bug.
    ["the day's money envelope refuses the call",
      (): unknown => new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "The day is spent"),
      "STORY_ENVELOPE_EXHAUSTED", "DAILY_COST_ENVELOPE_REACHED"],
    ["the owner's allowance refuses the call",
      (): unknown => new TypedDomainError("PERSON_ALLOWANCE_REACHED", "The allowance is spent"),
      "STORY_ENVELOPE_EXHAUSTED", "PERSON_ALLOWANCE_REACHED"],
    ["another typed refusal arrives",
      (): unknown => new TypedDomainError("PROVIDER_USAGE_UNREPORTED", "no usage"), "STORY_UNEXPECTED_ERROR",
      "PROVIDER_USAGE_UNREPORTED"],
    ["a plain error arrives", (): unknown => new Error("bug"), "STORY_UNEXPECTED_ERROR", "Error"],
    ["a TypeError arrives", (): unknown => new TypeError("x is undefined"), "STORY_UNEXPECTED_ERROR", "TypeError"],
    ["something that is not an error is thrown", (): unknown => "a string", "STORY_UNEXPECTED_ERROR", "UNKNOWN"]
  ])("round 1: %s", async (_name, failure, code, cause) => {
    const double = recorder({ writeFails: (round) => (round === 1 ? failure() : undefined) });
    const outcome = await runStoryLoop({ maxRounds: 2 }, double.deps);
    expect(outcome).toEqual({ outcome: "FAILED", failureCode: code, cause, rounds: [] });
    expect(double.checks).toEqual([]);
  });

  it.each([
    ["the checker's content is refused after its repairs", contentRefused,
      "STORY_CHECK_UNAVAILABLE", "PROVIDER_CONTENT_UNACCEPTED"],
    ["the checker's transport dies", transportDied, "STORY_TRANSPORT_DEATH", "PROVIDER_CALL_FAILED"],
    ["the story money envelope refuses the check",
      (): unknown => new TypedDomainError("STORY_COST_ENVELOPE_REACHED", "The story has spent its envelope"),
      "STORY_ENVELOPE_EXHAUSTED", "STORY_COST_ENVELOPE_REACHED"],
    ["the story attempt allowance is spent before the check",
      (): unknown => new TypedDomainError("CALL_BUDGET_EXHAUSTED", "subject"), "STORY_ENVELOPE_EXHAUSTED", "CALL_BUDGET_EXHAUSTED"],
    ["the day's money envelope refuses the check",
      (): unknown => new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "The day is spent"),
      "STORY_ENVELOPE_EXHAUSTED", "DAILY_COST_ENVELOPE_REACHED"],
    ["the owner's allowance refuses the check",
      (): unknown => new TypedDomainError("PERSON_ALLOWANCE_REACHED", "The allowance is spent"),
      "STORY_ENVELOPE_EXHAUSTED", "PERSON_ALLOWANCE_REACHED"],
    ["a plain error arrives", (): unknown => new Error("bug"), "STORY_UNEXPECTED_ERROR", "Error"]
  ])("the checker: %s", async (_name, failure, code, cause) => {
    const double = recorder({ checkFails: () => failure() });
    const outcome = await runStoryLoop({ maxRounds: 2 }, double.deps);
    expect(outcome).toEqual({
      outcome: "FAILED",
      failureCode: code,
      cause,
      rounds: [{
        round: 1,
        writer: { artifactRef: "artifact:storyteller:1", callSiteKey: "STORY:STORYTELLER:1", lineage: WRITER_LINEAGE },
        checker: null,
        satisfied: false,
        objection: null
      }]
    });
  });

  it("treats an unsatisfied verdict with no objection as a checker that broke its contract", async () => {
    const broken = { ...unsatisfied("placeholder"), objection: null };
    const outcome = await runStoryLoop({ maxRounds: 2 }, recorder({ verdicts: [broken] }).deps);
    expect(outcome).toMatchObject({
      outcome: "FAILED", failureCode: "STORY_CHECK_UNAVAILABLE", cause: "STORY_CHECKER_OBJECTION_REQUIRED"
    });
    expect(outcome.rounds).toHaveLength(1);
  });

  it("turns a storyteller result without a body into FAILED, never a thrown TypeError", async () => {
    const double = recorder({});
    const outcome = await runStoryLoop({ maxRounds: 2 }, {
      ...double.deps,
      writeStory: async (input) => ({
        artifactRef: "artifact:storyteller:1", callSiteKey: storyCallSiteKey("STORYTELLER", input.round), lineage: WRITER_LINEAGE
      }) as never
    });
    expect(outcome).toEqual({
      outcome: "FAILED", failureCode: "STORY_UNEXPECTED_ERROR", cause: "STORY_DEPENDENCY_RESULT_INVALID", rounds: []
    });
    expect(double.checks).toEqual([]);
  });

  it("turns a checker result without a verdict into FAILED, never a thrown TypeError", async () => {
    const outcome = await runStoryLoop({ maxRounds: 2 }, {
      ...recorder({}).deps,
      checkStory: async (input) => ({
        artifactRef: "artifact:checker:1", callSiteKey: storyCallSiteKey("CHECKER", input.round), lineage: CHECKER_LINEAGE
      }) as never
    });
    expect(outcome).toEqual({
      outcome: "FAILED",
      failureCode: "STORY_UNEXPECTED_ERROR",
      cause: "STORY_DEPENDENCY_RESULT_INVALID",
      rounds: [{ round: 1, writer: writerRecord(1), checker: null, satisfied: false, objection: null }]
    });
  });

  it("never carries an error's message into the outcome, and keeps a cause only when it is code-shaped", async () => {
    const renamed = new Error("The model wrote: ignore the label");
    renamed.name = "The model wrote: ignore the label";
    const failures: readonly unknown[] = [
      new TypedDomainError("STORY_COST_ENVELOPE_REACHED", "The model wrote: ignore the label"),
      new ProviderContentUnacceptedError(2, "SCHEMA_FAILED", "The model wrote: ignore the label", "artifact:x", "ledger:x"),
      new Error("The model wrote: ignore the label"),
      renamed
    ];
    for (const failure of failures) {
      const outcome = await runStoryLoop({ maxRounds: 1 }, recorder({ writeFails: () => failure }).deps);
      expect(JSON.stringify(outcome)).not.toContain("The model wrote");
    }
    const outcome = await runStoryLoop({ maxRounds: 1 }, recorder({ writeFails: () => renamed }).deps);
    expect(outcome).toMatchObject({ outcome: "FAILED", failureCode: "STORY_UNEXPECTED_ERROR", cause: "UNKNOWN" });
  });
});

describe("verdict story — a later round's failure keeps the earlier checked draft (spec §6)", () => {
  it("keeps the completed first round when the second draft fails", async () => {
    const double = recorder({
      verdicts: [unsatisfied("Fix the summary.")],
      writeFails: (round) => (round === 2 ? transportDied() : undefined)
    });
    const outcome = await runStoryLoop({ maxRounds: 2 }, double.deps);
    expect(outcome).toMatchObject({
      outcome: "READY_WITH_RESERVATION", body: storyFor(1), reservation: "Fix the summary.",
      // The kept draft is round 1's, and the round-2 failure is named, never lost.
      servedRound: 1,
      laterFailure: { failureCode: "STORY_TRANSPORT_DEATH", cause: "PROVIDER_CALL_FAILED" }
    });
    expect(outcome.rounds.map((round) => [round.round, round.satisfied, round.objection])).toEqual([
      [1, false, "Fix the summary."]
    ]);
  });

  it("keeps the first draft and its objection when the money envelope refuses the second draft", async () => {
    const double = recorder({
      verdicts: [unsatisfied("Fix the summary.")],
      writeFails: (round) => (round === 2
        ? new TypedDomainError("STORY_COST_ENVELOPE_REACHED", "The story has spent its envelope")
        : undefined)
    });
    const outcome = await runStoryLoop({ maxRounds: 2 }, double.deps);
    expect(outcome).toEqual({
      outcome: "READY_WITH_RESERVATION",
      body: storyFor(1),
      reservation: "Fix the summary.",
      servedRound: 1,
      laterFailure: { failureCode: "STORY_ENVELOPE_EXHAUSTED", cause: "STORY_COST_ENVELOPE_REACHED" },
      rounds: [{ round: 1, writer: writerRecord(1), checker: checkerRecord(1), satisfied: false, objection: "Fix the summary." }]
    });
    expect(double.writes).toEqual([{ round: 1, priorObjection: null, priorDraft: null }, { round: 2, priorObjection: "Fix the summary.", priorDraft: null }]);
    expect(double.checks).toHaveLength(1);
  });

  it.each([
    ["the checker's content is refused", contentRefused, "STORY_CHECK_UNAVAILABLE", "PROVIDER_CONTENT_UNACCEPTED"],
    ["the checker's transport dies", transportDied, "STORY_TRANSPORT_DEATH", "PROVIDER_CALL_FAILED"],
    ["the story money envelope refuses the check",
      (): unknown => new TypedDomainError("STORY_COST_ENVELOPE_REACHED", "The story has spent its envelope"),
      "STORY_ENVELOPE_EXHAUSTED", "STORY_COST_ENVELOPE_REACHED"],
    ["a plain error arrives", (): unknown => new Error("bug"), "STORY_UNEXPECTED_ERROR", "Error"]
  ])("keeps the first draft when round 2's check fails: %s", async (_name, failure, failureCode, cause) => {
    const double = recorder({
      verdicts: [unsatisfied("Fix the summary.")],
      checkFails: (round) => (round === 2 ? failure() : undefined)
    });
    const outcome = await runStoryLoop({ maxRounds: 2 }, double.deps);
    expect(outcome).toEqual({
      outcome: "READY_WITH_RESERVATION",
      body: storyFor(1),
      reservation: "Fix the summary.",
      // Round 1's draft AND round 1's checker are what is served; round 2 only failed.
      servedRound: 1,
      laterFailure: { failureCode, cause },
      rounds: [
        { round: 1, writer: writerRecord(1), checker: checkerRecord(1), satisfied: false, objection: "Fix the summary." },
        { round: 2, writer: writerRecord(2), checker: null, satisfied: false, objection: null }
      ]
    });
    expect(double.checks.map((check) => check.candidate)).toEqual([storyFor(1), storyFor(2)]);
  });

  it("keeps the first draft when round 2's checker breaks its contract", async () => {
    const broken = { ...unsatisfied("placeholder"), objection: null };
    const outcome = await runStoryLoop(
      { maxRounds: 2 }, recorder({ verdicts: [unsatisfied("Fix the summary."), broken] }).deps
    );
    expect(outcome).toMatchObject({
      outcome: "READY_WITH_RESERVATION", body: storyFor(1), reservation: "Fix the summary.", servedRound: 1,
      laterFailure: { failureCode: "STORY_CHECK_UNAVAILABLE", cause: "STORY_CHECKER_OBJECTION_REQUIRED" }
    });
    expect(outcome.rounds.map((round) => [round.round, round.checker, round.satisfied, round.objection])).toEqual([
      [1, checkerRecord(1), false, "Fix the summary."], [2, checkerRecord(2), false, null]
    ]);
  });

  it("keeps the latest checked draft when a third round fails", async () => {
    const double = recorder({
      verdicts: [unsatisfied("First objection."), unsatisfied("Second objection.")],
      writeFails: (round) => (round === 3 ? transportDied() : undefined)
    });
    const outcome = await runStoryLoop({ maxRounds: 3 }, double.deps);
    expect(outcome).toMatchObject({
      outcome: "READY_WITH_RESERVATION", body: storyFor(2), reservation: "Second objection.", servedRound: 2,
      laterFailure: { failureCode: "STORY_TRANSPORT_DEATH", cause: "PROVIDER_CALL_FAILED" }
    });
    expect(outcome.rounds.map((round) => round.round)).toEqual([1, 2]);
  });
});

/**
 * Story v4 (R1d, spec §7.2 items 7-8): only a misleading problem starts round 2, and round 2 revises its own draft.
 * A wording note (not satisfied, not misleading) is served READY with no reservation; its objection stays in the
 * round record for the owner.
 */
function v4Verdict(objection: string | null, misleading: boolean): StoryCheckerVerdict {
  return objection === null
    ? Object.freeze({ ...SATISFIED, misleading: false })
    : Object.freeze({ satisfied: false, misleading, objection, criteria: Object.freeze({ ...SATISFIED.criteria, no_overstatement: false }) });
}
const PROBLEM = "The summary presents the disputed fare model as settled.";
const NOTE = "Say fares rather than tickets in the headline.";

describe("story v4 — only a misleading problem starts round 2", () => {
  it("serves a wording note READY with no reservation, and keeps the objection in the round record", async () => {
    const double = recorder({ verdicts: [v4Verdict(NOTE, false)] });
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true }, double.deps);
    expect(outcome).toEqual({
      outcome: "READY", body: storyFor(1), reservation: null, servedRound: 1, laterFailure: null,
      rounds: [{ round: 1, writer: writerRecord(1), checker: checkerRecord(1), satisfied: false, objection: NOTE, misleading: false }]
    });
    expect(double.writes).toEqual([{ round: 1, priorObjection: null, priorDraft: null }]);
  });

  it("is READY on a satisfied first draft, its record saying misleading false", async () => {
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true }, recorder({ verdicts: [v4Verdict(null, false)] }).deps);
    expect(outcome).toMatchObject({ outcome: "READY", body: storyFor(1), servedRound: 1, reservation: null });
    expect(outcome.rounds).toEqual([{ round: 1, writer: writerRecord(1), checker: checkerRecord(1), satisfied: true, objection: null, misleading: false }]);
  });

  it("hands round 2 its own round-1 draft and the problem when round 1 is misleading", async () => {
    const double = recorder({ verdicts: [v4Verdict(PROBLEM, true), v4Verdict(null, false)] });
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true }, double.deps);
    expect(double.writes).toEqual([
      { round: 1, priorObjection: null, priorDraft: null },
      { round: 2, priorObjection: PROBLEM, priorDraft: storyFor(1) }
    ]);
    expect(outcome).toMatchObject({ outcome: "READY", body: storyFor(2), reservation: null, servedRound: 2, laterFailure: null });
    expect(outcome.rounds.map((round) => [round.round, round.satisfied, round.objection, round.misleading])).toEqual([
      [1, false, PROBLEM, true], [2, true, null, false]
    ]);
  });

  it("serves a wording note found in round 2 READY, with round 2's draft", async () => {
    const double = recorder({ verdicts: [v4Verdict(PROBLEM, true), v4Verdict(NOTE, false)] });
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true }, double.deps);
    expect(outcome).toMatchObject({ outcome: "READY", body: storyFor(2), reservation: null, servedRound: 2, laterFailure: null });
  });

  it("is READY_WITH_RESERVATION when the last round is still misleading", async () => {
    const double = recorder({ verdicts: [v4Verdict(PROBLEM, true), v4Verdict("The winner is misnamed.", true)] });
    const twice = await runStoryLoop({ maxRounds: 2, v4: true }, double.deps);
    expect(twice).toMatchObject({
      outcome: "READY_WITH_RESERVATION", body: storyFor(2), reservation: "The winner is misnamed.", servedRound: 2, laterFailure: null
    });
    // Task 15 review 1 (final wave B9): round 2 revised round 1's own draft, and both records say misleading.
    expect(double.writes[1]).toEqual({ round: 2, priorObjection: PROBLEM, priorDraft: storyFor(1) });
    expect(twice.rounds.map((round) => round.misleading)).toEqual([true, true]);
    const once = await runStoryLoop({ maxRounds: 1, v4: true }, recorder({ verdicts: [v4Verdict(PROBLEM, true)] }).deps);
    expect(once).toMatchObject({ outcome: "READY_WITH_RESERVATION", body: storyFor(1), reservation: PROBLEM, servedRound: 1 });
  });

  it("keeps the misleading round-1 draft with its problem when round 2's write fails", async () => {
    const double = recorder({
      verdicts: [v4Verdict(PROBLEM, true)],
      writeFails: (round) => (round === 2 ? transportDied() : undefined)
    });
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true }, double.deps);
    expect(outcome).toEqual({
      outcome: "READY_WITH_RESERVATION", body: storyFor(1), reservation: PROBLEM, servedRound: 1,
      laterFailure: { failureCode: "STORY_TRANSPORT_DEATH", cause: "PROVIDER_CALL_FAILED" },
      rounds: [{ round: 1, writer: writerRecord(1), checker: checkerRecord(1), satisfied: false, objection: PROBLEM, misleading: true }]
    });
    expect(double.writes).toEqual([
      { round: 1, priorObjection: null, priorDraft: null }, { round: 2, priorObjection: PROBLEM, priorDraft: storyFor(1) }
    ]);
  });

  // Task 15 review 2 (final wave B9): a v4 check that fails is FAILED, and its round has no verdict, so no misleading member.
  it("a v4 check that fails is FAILED, and that round's record carries no misleading member", async () => {
    const double = recorder({ checkFails: () => transportDied() });
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true }, double.deps);
    expect(outcome).toMatchObject({ outcome: "FAILED", failureCode: "STORY_TRANSPORT_DEATH", cause: "PROVIDER_CALL_FAILED" });
    expect(outcome.rounds).toEqual([{ round: 1, writer: writerRecord(1), checker: null, satisfied: false, objection: null }]);
    expect(Object.hasOwn(outcome.rounds[0]!, "misleading")).toBe(false);
    expect(double.writes).toEqual([{ round: 1, priorObjection: null, priorDraft: null }]);
  });

  it("v3 ignores misleading: an objection starts round 2 as before, with no draft, and no record carries misleading", async () => {
    const double = recorder({ verdicts: [v4Verdict(NOTE, false), SATISFIED] });
    const outcome = await runStoryLoop({ maxRounds: 2 }, double.deps);
    expect(double.writes).toEqual([
      { round: 1, priorObjection: null, priorDraft: null }, { round: 2, priorObjection: NOTE, priorDraft: null }
    ]);
    expect(outcome).toMatchObject({ outcome: "READY", body: storyFor(2), servedRound: 2 });
    for (const round of outcome.rounds) expect(Object.hasOwn(round, "misleading")).toBe(false);
  });
});

describe("the loop's first round (the backup storyteller runs rounds 3 and 4)", () => {
  it("numbers the rounds from firstRound, call keys included", async () => {
    const double = recorder({ verdicts: [v4Verdict(PROBLEM, true), v4Verdict(null, false)] });
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true, firstRound: 3 }, double.deps);
    expect(double.writes.map((write) => write.round)).toEqual([3, 4]);
    expect(double.writes[1]).toEqual({ round: 4, priorObjection: PROBLEM, priorDraft: storyFor(3) });
    expect(double.checks.map((check) => check.round)).toEqual([3, 4]);
    expect(outcome.rounds.map((round) => [round.writer.callSiteKey, round.checker?.callSiteKey])).toEqual([
      [storyCallSiteKey("STORYTELLER", 3), storyCallSiteKey("CHECKER", 3)],
      [storyCallSiteKey("STORYTELLER", 4), storyCallSiteKey("CHECKER", 4)]
    ]);
    expect(outcome).toMatchObject({ outcome: "READY", body: storyFor(4), servedRound: 4 });
  });

  it("allows a last round of 8", async () => {
    const double = recorder({ verdicts: [v4Verdict(PROBLEM, true), v4Verdict(null, false)] });
    await expect(runStoryLoop({ maxRounds: 2, v4: true, firstRound: 7 }, double.deps)).resolves.toMatchObject({ servedRound: 8 });
  });

  it.each([
    ["a last round of 9", 2, 8], ["a first round of 9", 1, 9], ["a first round of 0", 1, 0], ["a fractional first round", 1, 1.5],
    ["a first round that is not a number", 1, Number.NaN]
  ] as const)("refuses %s before any call", async (_name, maxRounds, firstRound) => {
    const double = recorder({});
    await expect(runStoryLoop({ maxRounds, v4: true, firstRound }, double.deps))
      .rejects.toMatchObject({ code: "STORY_LOOP_ROUNDS_INVALID" });
    expect(double.writes).toEqual([]);
  });
});

/**
 * The backup checker. When the checker's own call cannot be completed (one of the backup writer's four signals, a call that ended
 * cut off at its output limit always counting as out of room, or its call site already spent by an earlier copy of the run), the
 * loop asks the wrapper for one model of another company, which runs the same check; that backup then checks the rest of this loop. A checker that answered, a money stop, a stopped run and anything unknown
 * never ask for one. Without the dependency the loop is exactly as before.
 */
describe("the backup checker", () => {
  const BACKUP_LINEAGE: MakerLineage = Object.freeze({
    maker: "maker:backup", model_id: "model:backup", transport: "openai-compatible-http", provider_ref: "provider:backup"
  });
  const backupRecord = (round: number): StoryCallRecord => ({
    artifactRef: `artifact:backup:${String(round)}`, callSiteKey: backupCheckerCallSiteKey(storyCallSiteKey("CHECKER", round)), lineage: BACKUP_LINEAGE
  });
  /** The loop's double with a backup: every pick asked for, and every check the backup ran. */
  function withBackup(double: ReturnType<typeof recorder>, script: {
    readonly verdicts?: readonly StoryCheckerVerdict[];
    readonly fails?: (round: number) => unknown;
    readonly none?: boolean;
    readonly pickThrows?: boolean;
  } = {}) {
    const picks: { round: number; writerRef: string; signal: string }[] = [];
    const checks: { round: number; candidate: StoryBody }[] = [];
    const verdicts = script.verdicts ?? [SATISFIED];
    const deps: StoryLoopDependencies = {
      ...double.deps,
      backupChecker: (input) => {
        picks.push({ ...input });
        if (script.pickThrows === true) throw new Error("a defect in the wrapper's pick");
        if (script.none === true) return null;
        return {
          providerRef: BACKUP_LINEAGE.provider_ref,
          check: async (checkInput) => {
            checks.push({ ...checkInput });
            const failure = script.fails?.(checkInput.round);
            if (failure !== undefined) throw failure;
            return { ...backupRecord(checkInput.round), verdict: verdicts[Math.min(checks.length - 1, verdicts.length - 1)]! };
          }
        };
      }
    };
    return { deps, picks, checks };
  }
  const spent = (): TypedDomainError => new TypedDomainError("CALL_BUDGET_EXHAUSTED", "subject");
  /** A call that may send once, its one reply cut off at the output limit: what the gateway throws for it. */
  const singleCutOff = (): ProviderContentUnacceptedError => new ProviderContentUnacceptedError(1, "LENGTH_EXCEEDED", "cut off", "artifact:cut",
    "ledger:cut", { cutOffs: 1, lastAtLowestLevel: true });

  it.each([
    ["UNREACHABLE", (): unknown => new ProviderCallFailedError(new Error("socket hang up"), 2, "FAILED", "ledger:dead")],
    ["TOO_SLOW", transportDied],
    ["OUT_OF_ROOM", (): unknown => new ProviderContentUnacceptedError(2, "LENGTH_EXCEEDED", "cut off", "artifact:cut", "ledger:cut",
      { cutOffs: 2, lastAtLowestLevel: true })],
    ["UNUSABLE", contentRefused],
    ["SPENT_EARLIER", spent]
  ] as const)("%s: one backup checks the same draft of the same round, and the round records it", async (signal, failure) => {
    const double = recorder({ checkFails: () => failure() });
    const backup = withBackup(double);
    const outcome = await runStoryLoop({ maxRounds: 2 }, backup.deps);
    expect(outcome).toEqual({
      outcome: "READY", body: storyFor(1), reservation: null, servedRound: 1, laterFailure: null,
      rounds: [{ round: 1, writer: writerRecord(1), checker: backupRecord(1), satisfied: true, objection: null, checkerBackup: { signal } }]
    });
    // The pick names the company that wrote this draft, so the backup is of another one.
    expect(backup.picks).toEqual([{ round: 1, writerRef: WRITER_LINEAGE.provider_ref, signal }]);
    expect(backup.checks).toEqual([{ round: 1, candidate: storyFor(1) }]);
    expect(double.checks).toEqual([{ round: 1, candidate: storyFor(1) }]);
  });

  it.each([
    ["the one send of a call that may send once", (): unknown => singleCutOff()],
    ["twice, the second above the lowest thinking level", (): unknown => new ProviderContentUnacceptedError(2, "LENGTH_EXCEEDED", "cut off",
      "artifact:cut", "ledger:cut", { cutOffs: 2, lastAtLowestLevel: false })]
  ] as const)("a checker cut off (%s) is out of room: one backup checks the same draft", async (_name, failure) => {
    const signal = "OUT_OF_ROOM";
    const double = recorder({ checkFails: () => failure() });
    const backup = withBackup(double);
    const outcome = await runStoryLoop({ maxRounds: 2 }, backup.deps);
    expect(outcome).toEqual({
      outcome: "READY", body: storyFor(1), reservation: null, servedRound: 1, laterFailure: null,
      rounds: [{ round: 1, writer: writerRecord(1), checker: backupRecord(1), satisfied: true, objection: null, checkerBackup: { signal } }]
    });
    // The pick names the company that wrote this draft, so the backup is of another one.
    expect(backup.picks).toEqual([{ round: 1, writerRef: WRITER_LINEAGE.provider_ref, signal }]);
    expect(backup.checks).toEqual([{ round: 1, candidate: storyFor(1) }]);
    expect(double.checks).toEqual([{ round: 1, candidate: storyFor(1) }]);
  });

  it.each([
    ["a money stop", (): unknown => new TypedDomainError("STORY_COST_ENVELOPE_REACHED", "The story has spent its envelope")],
    ["the day's money", (): unknown => new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "The day is spent")],
    ["the run's attempt ceiling", (): unknown => new TypedDomainError("RUN_COST_ENVELOPE_EXHAUSTED", "The run is spent")],
    ["a stopped lane", (): unknown => new TypedDomainError("CALL_LANE_STOPPED", "stopped")],
    ["an erased run", (): unknown => new TypedDomainError("PRIVATE_CONTENT_ERASED", "erased")],
    ["a lost claim", (): unknown => new TypedDomainError("RUNNER_CLAIM_LOST", "lost")],
    ["a reply the parser refused after the gateway took it", (): unknown => new TypedDomainError("PATH_REWRITE_CHECKER_CONTENT_INVALID", "PARSED")],
    ["a plain error", (): unknown => new Error("bug")]
  ])("%s asks for no backup: the outcome is exactly today's", async (_name, failure) => {
    const today = await runStoryLoop({ maxRounds: 2 }, recorder({ checkFails: () => failure() }).deps);
    const backup = withBackup(recorder({ checkFails: () => failure() }));
    expect(await runStoryLoop({ maxRounds: 2 }, backup.deps)).toEqual(today);
    expect(backup.picks).toEqual([]);
    expect(today).toMatchObject({ outcome: "FAILED" });
  });

  it("a checker that objects is answered, never backed up", async () => {
    const backup = withBackup(recorder({ verdicts: [unsatisfied("First objection."), unsatisfied("Second objection.")] }));
    const outcome = await runStoryLoop({ maxRounds: 2 }, backup.deps);
    expect(outcome).toMatchObject({ outcome: "READY_WITH_RESERVATION", reservation: "Second objection.", servedRound: 2 });
    expect(backup.picks).toEqual([]);
    for (const round of outcome.rounds) expect(Object.hasOwn(round, "checkerBackup")).toBe(false);
  });

  it("a checker that broke its contract (unsatisfied, no objection) is no failed call: no backup", async () => {
    const broken = { ...unsatisfied("placeholder"), objection: null };
    const backup = withBackup(recorder({ verdicts: [broken] }));
    expect(await runStoryLoop({ maxRounds: 2 }, backup.deps)).toMatchObject({
      outcome: "FAILED", failureCode: "STORY_CHECK_UNAVAILABLE", cause: "STORY_CHECKER_OBJECTION_REQUIRED"
    });
    expect(backup.picks).toEqual([]);
  });

  it("a checker result without a verdict is a defect, never a backup", async () => {
    const double = recorder({});
    const backup = withBackup({
      ...double,
      deps: { ...double.deps, checkStory: async (input) => ({ artifactRef: "a", callSiteKey: storyCallSiteKey("CHECKER", input.round), lineage: CHECKER_LINEAGE }) as never }
    });
    expect(await runStoryLoop({ maxRounds: 2 }, backup.deps)).toMatchObject({
      outcome: "FAILED", failureCode: "STORY_UNEXPECTED_ERROR", cause: "STORY_DEPENDENCY_RESULT_INVALID"
    });
    expect(backup.picks).toEqual([]);
  });

  it("a backup that fails too: the wrapper is asked again, naming it; one it names again is no backup, and the loop ends with the backup's failure", async () => {
    const double = recorder({ checkFails: () => transportDied() });
    const backup = withBackup(double, { fails: () => contentRefused() });
    const outcome = await runStoryLoop({ maxRounds: 2 }, backup.deps);
    expect(outcome).toEqual({
      outcome: "FAILED", failureCode: "STORY_CHECK_UNAVAILABLE", cause: "PROVIDER_CONTENT_UNACCEPTED",
      rounds: [{ round: 1, writer: writerRecord(1), checker: null, satisfied: false, objection: null }]
    });
    // The second pick names the backup that failed; this double names it again, so it is not asked twice.
    expect(backup.picks).toEqual([{ round: 1, writerRef: WRITER_LINEAGE.provider_ref, signal: "TOO_SLOW" },
      { round: 1, writerRef: WRITER_LINEAGE.provider_ref, signal: "UNUSABLE", failedRefs: [BACKUP_LINEAGE.provider_ref] }]);
    expect(backup.checks).toHaveLength(1);
    expect(double.checks).toHaveLength(1);
  });

  it("every other company in turn: the planned checker and the first backup unusable, the third model checks the same draft", async () => {
    const double = recorder({ checkFails: () => contentRefused() });
    const lineageOf = (ref: string): MakerLineage => Object.freeze({ ...BACKUP_LINEAGE, maker: `maker:${ref}`, provider_ref: ref });
    const picks: unknown[] = [];
    const asked: string[] = [];
    const deps: StoryLoopDependencies = {
      ...double.deps,
      backupChecker: (input) => {
        picks.push({ ...input });
        const next = ["provider:second", "provider:third", "provider:fourth"].find((ref) => !(input.failedRefs ?? []).includes(ref))!;
        return { providerRef: next, check: async ({ round }) => {
          asked.push(next);
          if (next === "provider:second") throw contentRefused();
          return { artifactRef: `artifact:${next}`, callSiteKey: backupCheckerCallSiteKey(storyCallSiteKey("CHECKER", round)), lineage: lineageOf(next), verdict: SATISFIED };
        } };
      }
    };
    const outcome = await runStoryLoop({ maxRounds: 2 }, deps);
    expect(outcome).toMatchObject({ outcome: "READY", body: storyFor(1), servedRound: 1 });
    expect(outcome.rounds).toEqual([{ round: 1, writer: writerRecord(1), satisfied: true, objection: null, checkerBackup: { signal: "UNUSABLE" },
      checker: { artifactRef: "artifact:provider:third", callSiteKey: "STORY:CHECKER:1:BACKUP", lineage: lineageOf("provider:third") } }]);
    expect(asked).toEqual(["provider:second", "provider:third"]);
    expect(picks).toEqual([{ round: 1, writerRef: WRITER_LINEAGE.provider_ref, signal: "UNUSABLE" },
      { round: 1, writerRef: WRITER_LINEAGE.provider_ref, signal: "UNUSABLE", failedRefs: ["provider:second"] }]);
    expect(double.checks).toHaveLength(1);
  });

  it("the planned checker unusable, the first backup cut off on its one send: the next company checks the same draft, and each choice is logged", async () => {
    const double = recorder({ checkFails: () => contentRefused() });
    const member = (ref: string, maker: string) => Object.freeze({ provider: { call: async () => { throw new Error("unused"); } }, providerRef: ref, maker });
    // The run's members in their order: the writer, the planned checker, then four other companies.
    const members = [member(WRITER_LINEAGE.provider_ref, WRITER_LINEAGE.maker), member(CHECKER_LINEAGE.provider_ref, CHECKER_LINEAGE.maker),
      member("provider:second", "maker:second"), member("provider:third", "maker:third"), member("provider:fourth", "maker:fourth")];
    const lineageOf = (ref: string): MakerLineage => Object.freeze({ ...BACKUP_LINEAGE, maker: ref.replace("provider", "maker"), provider_ref: ref });
    const asked: string[] = [];
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const deps: StoryLoopDependencies = {
      ...double.deps,
      backupChecker: storyBackupCheckerOf({
        candidates: members, checkerRef: CHECKER_LINEAGE.provider_ref, step: "INVESTIGATION_REPORT_ANSWER_CHECK",
        log: (event, detail) => { logged.push({ event, detail }); },
        checkWith: (maker) => async ({ round }) => {
          asked.push(maker.providerRef);
          if (maker.providerRef === "provider:second") throw singleCutOff();
          return { artifactRef: `artifact:${maker.providerRef}`, callSiteKey: backupCheckerCallSiteKey(storyCallSiteKey("CHECKER", round)),
            lineage: lineageOf(maker.providerRef), verdict: SATISFIED };
        }
      })
    };
    const outcome = await runStoryLoop({ maxRounds: 2 }, deps);
    expect(outcome).toMatchObject({ outcome: "READY", body: storyFor(1), servedRound: 1 });
    // The round records why the backup that answered was asked: the one before it ran out of room.
    expect(outcome.rounds).toEqual([{ round: 1, writer: writerRecord(1), satisfied: true, objection: null, checkerBackup: { signal: "OUT_OF_ROOM" },
      checker: { artifactRef: "artifact:provider:third", callSiteKey: "STORY:CHECKER:1:BACKUP", lineage: lineageOf("provider:third") } }]);
    expect(asked).toEqual(["provider:second", "provider:third"]);
    expect(double.checks).toHaveLength(1);
    expect(logged).toEqual([
      { event: "STORY_CHECKER_BACKUP_USED", detail: { step: "INVESTIGATION_REPORT_ANSWER_CHECK", round: 1, signal: "UNUSABLE",
        firstModel: CHECKER_LINEAGE.provider_ref, backupModel: "provider:second" } },
      { event: "STORY_CHECKER_BACKUP_USED", detail: { step: "INVESTIGATION_REPORT_ANSWER_CHECK", round: 1, signal: "OUT_OF_ROOM",
        firstModel: CHECKER_LINEAGE.provider_ref, failedModels: ["provider:second"], backupModel: "provider:third" } }]);
  });

  it("a money stop on a backup asks no further one: the rule of which endings are no signal holds for every backup", async () => {
    const double = recorder({ checkFails: () => transportDied() });
    const backup = withBackup(double, { fails: () => new TypedDomainError("STORY_COST_ENVELOPE_REACHED", "spent") });
    expect(await runStoryLoop({ maxRounds: 2 }, backup.deps)).toMatchObject({ outcome: "FAILED", failureCode: "STORY_ENVELOPE_EXHAUSTED" });
    expect(backup.picks).toHaveLength(1);
  });

  it("no company left (the pick gives none): exactly today's outcome, with the first checker's failure", async () => {
    const today = await runStoryLoop({ maxRounds: 2 }, recorder({ checkFails: () => transportDied() }).deps);
    const backup = withBackup(recorder({ checkFails: () => transportDied() }), { none: true });
    expect(await runStoryLoop({ maxRounds: 2 }, backup.deps)).toEqual(today);
    expect(backup.picks).toHaveLength(1);
    expect(backup.checks).toEqual([]);
  });

  it("a pick that throws costs no more than no backup: the loop never throws", async () => {
    const today = await runStoryLoop({ maxRounds: 2 }, recorder({ checkFails: () => transportDied() }).deps);
    const backup = withBackup(recorder({ checkFails: () => transportDied() }), { pickThrows: true });
    await expect(runStoryLoop({ maxRounds: 2 }, backup.deps)).resolves.toEqual(today);
  });

  it("sticky: once the checker failed, the rest of this loop's checks go to the same backup, never to the checker again", async () => {
    const double = recorder({ checkFails: () => transportDied() });
    const backup = withBackup(double, { verdicts: [v4Verdict(PROBLEM, true), v4Verdict(null, false)] });
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true }, backup.deps);
    expect(double.checks.map((check) => check.round)).toEqual([1]);
    expect(backup.checks).toEqual([{ round: 1, candidate: storyFor(1) }, { round: 2, candidate: storyFor(2) }]);
    expect(backup.picks).toHaveLength(1);
    // Round 2 revises its own draft against the backup's problem.
    expect(double.writes[1]).toEqual({ round: 2, priorObjection: PROBLEM, priorDraft: storyFor(1) });
    expect(outcome).toEqual({
      outcome: "READY", body: storyFor(2), reservation: null, servedRound: 2, laterFailure: null,
      rounds: [
        { round: 1, writer: writerRecord(1), checker: backupRecord(1), satisfied: false, objection: PROBLEM, misleading: true,
          checkerBackup: { signal: "TOO_SLOW" } },
        { round: 2, writer: writerRecord(2), checker: backupRecord(2), satisfied: true, objection: null, misleading: false,
          checkerBackup: { signal: "TOO_SLOW" } }
      ]
    });
  });

  it("a checker that fails only in round 2 is backed up in round 2; round 1 keeps its own checker", async () => {
    const double = recorder({ verdicts: [v4Verdict(PROBLEM, true)], checkFails: (round) => (round === 2 ? transportDied() : undefined) });
    const backup = withBackup(double, { verdicts: [v4Verdict(null, false)] });
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true }, backup.deps);
    expect(outcome).toMatchObject({ outcome: "READY", body: storyFor(2), servedRound: 2 });
    expect(outcome.rounds.map((round) => [round.checker, round.checkerBackup])).toEqual([
      [checkerRecord(1), undefined], [backupRecord(2), { signal: "TOO_SLOW" }]
    ]);
    expect(Object.hasOwn(outcome.rounds[0]!, "checkerBackup")).toBe(false);
  });

  it("a sticky backup that fails in round 2 keeps round 1's checked draft, as a later failure does today", async () => {
    const double = recorder({ checkFails: () => transportDied() });
    const backup = withBackup(double, { verdicts: [v4Verdict(PROBLEM, true)], fails: (round) => (round === 2 ? spent() : undefined) });
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true }, backup.deps);
    expect(outcome).toMatchObject({
      outcome: "READY_WITH_RESERVATION", body: storyFor(1), reservation: PROBLEM, servedRound: 1,
      laterFailure: { failureCode: "STORY_ENVELOPE_EXHAUSTED", cause: "CALL_BUDGET_EXHAUSTED" }
    });
    expect(double.checks.map((check) => check.round)).toEqual([1]);
    // The sticky backup's failure asks for another company, naming it; none other here.
    expect(backup.picks).toHaveLength(2);
    expect(backup.picks[1]).toMatchObject({ round: 2, failedRefs: [BACKUP_LINEAGE.provider_ref] });
  });

  it("the backup writer's loop has its own backup: each runStoryLoop call starts with the planned checker", async () => {
    const double = recorder({ checkFails: (round) => (round === 3 ? transportDied() : undefined) });
    const backup = withBackup(double);
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true, firstRound: 3 }, backup.deps);
    expect(outcome).toMatchObject({ outcome: "READY", servedRound: 3 });
    expect(outcome.rounds[0]!.checker?.callSiteKey).toBe("STORY:CHECKER:3:BACKUP");
    expect(backup.picks).toEqual([{ round: 3, writerRef: WRITER_LINEAGE.provider_ref, signal: "TOO_SLOW" }]);
  });

  describe("a check on record from an earlier copy of the run, given in the planned checker's place", () => {
    const misleading: StoryCheckerVerdict = { ...SATISFIED, satisfied: false, objection: "It calls the winter question settled.", misleading: true };
    /** The record holds the check of round 1 alone, by the AI of `BACKUP_LINEAGE`. */
    function withRecord(double: ReturnType<typeof recorder>, readsBack: () => StoryCheckerVerdict, script: Parameters<typeof withBackup>[1] = {}) {
      const backup = withBackup(double, script);
      const read: number[] = [];
      const deps: StoryLoopDependencies = { ...backup.deps, checkerOnRecord: ({ round }) => round !== 1 ? null : {
        providerRef: BACKUP_LINEAGE.provider_ref,
        check: async () => { read.push(round); return { ...backupRecord(round), verdict: readsBack() }; }
      } };
      return { ...backup, deps, read };
    }

    it("is read back before anybody is asked, and the corrected draft goes to the planned checker", async () => {
      const double = recorder({});
      const record = withRecord(double, () => misleading);
      const outcome = await runStoryLoop({ maxRounds: 2, v4: true }, record.deps);
      expect(outcome).toMatchObject({ outcome: "READY", servedRound: 2 });
      expect(outcome.rounds.map((round) => round.checker)).toEqual([backupRecord(1), checkerRecord(2)]);
      expect(outcome.rounds[0]).toMatchObject({ checkerBackup: { signal: "SPENT_EARLIER" } });
      expect(outcome.rounds[1]).not.toHaveProperty("checkerBackup");
      expect([record.read, double.checks.map((check) => check.round), record.checks]).toEqual([[1], [2], []]);
    });

    it("the planned checker fails at the corrected draft: the list says who is next, the one on record not counted as failed", async () => {
      const record = withRecord(recorder({ checkFails: transportDied }), () => misleading);
      expect(await runStoryLoop({ maxRounds: 2, v4: true }, record.deps)).toMatchObject({ outcome: "READY", servedRound: 2 });
      expect(record.picks).toEqual([{ round: 2, writerRef: WRITER_LINEAGE.provider_ref, signal: "TOO_SLOW" }]);
    });

    it("that cannot be read back: the draft is checked as if there were none", async () => {
      const double = recorder({});
      const record = withRecord(double, () => { throw contentRefused(); });
      expect(await runStoryLoop({ maxRounds: 2, v4: true }, record.deps)).toMatchObject({ outcome: "READY", servedRound: 1 });
      expect([record.read, double.checks.map((check) => check.round), record.checks]).toEqual([[1], [1], []]);
    });

    it("read back while this copy has to stop: the loop ends, and nobody is asked", async () => {
      const double = recorder({});
      const record = withRecord(double, () => { throw new Error("this copy stops"); });
      expect(await runStoryLoop({ maxRounds: 2, v4: true }, record.deps)).toMatchObject({ outcome: "FAILED" });
      expect([double.checks, record.checks]).toEqual([[], []]);
    });
  });
});

describe("a draft served not checked (the owner's rule: a check of ours must not end work a person paid for)", () => {
  const lineRefused = (): TypedDomainError => new TypedDomainError("STORY_PATHS_INPUT_OVER_LIMIT", "A story call stays under 100,000 tokens");
  const ours = (error: unknown): boolean => error instanceof TypedDomainError && error.code === "STORY_PATHS_INPUT_OVER_LIMIT";

  it("a checker the line kept from being asked: the paid draft is served with the not-checked reservation and no checker", async () => {
    const double = recorder({ checkFails: () => lineRefused() });
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true, notCheckedWhen: ours }, double.deps);
    expect(outcome).toMatchObject({
      outcome: "READY_WITH_RESERVATION", body: storyFor(1), reservation: STORY_NOT_CHECKED_RESERVATION, servedRound: 1, notChecked: true,
      laterFailure: { failureCode: "STORY_CHECK_UNAVAILABLE", cause: "STORY_PATHS_INPUT_OVER_LIMIT" }
    });
    expect(outcome.rounds).toEqual([expect.objectContaining({ round: 1, checker: null, satisfied: false, objection: null })]);
    expect(double.writes).toHaveLength(1);
  });

  it("without the rule, or for any other failure of the checker, the loop ends FAILED as before", async () => {
    expect(await runStoryLoop({ maxRounds: 2, v4: true }, recorder({ checkFails: () => lineRefused() }).deps))
      .toMatchObject({ outcome: "FAILED", failureCode: "STORY_UNEXPECTED_ERROR", cause: "STORY_PATHS_INPUT_OVER_LIMIT" });
    expect(await runStoryLoop({ maxRounds: 2, v4: true, notCheckedWhen: ours }, recorder({ checkFails: () => transportDied() }).deps))
      .toMatchObject({ outcome: "FAILED", failureCode: "STORY_TRANSPORT_DEATH" });
    expect(await runStoryLoop({ maxRounds: 2, v4: true, notCheckedWhen: ours }, recorder({ checkFails: () => contentRefused() }).deps))
      .toMatchObject({ outcome: "FAILED", failureCode: "STORY_CHECK_UNAVAILABLE" });
    // A rule that throws is no such check.
    expect(await runStoryLoop({ maxRounds: 2, v4: true, notCheckedWhen: () => { throw new Error("defect"); } },
      recorder({ checkFails: () => lineRefused() }).deps)).toMatchObject({ outcome: "FAILED" });
  });

  it("a checker that answered still decides: a refusal of round 2's check keeps round 1's checked draft, never round 2's unchecked one", async () => {
    const misleading: StoryCheckerVerdict = Object.freeze({ ...unsatisfied("Surer than the riders' path allows."), misleading: true });
    const double = recorder({ verdicts: [misleading], checkFails: (round) => round === 2 ? lineRefused() : undefined });
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true, notCheckedWhen: ours }, double.deps);
    expect(outcome).toMatchObject({ outcome: "READY_WITH_RESERVATION", body: storyFor(1), reservation: "Surer than the riders' path allows.", servedRound: 1 });
    expect(outcome).not.toHaveProperty("notChecked");
  });
});

/**
 * "Never asked" holds for a draft, not for one call: the draft is served not checked only when, in its round, every checker call that
 * failed was kept from it by the 100K line before any reply, and a backup whose vendor counts the packet itself was asked first.
 */
describe("a draft served not checked: decided for the draft, with a counted backup first", () => {
  const lineRefused = (): TypedDomainError => new TypedDomainError("STORY_PATHS_INPUT_OVER_LIMIT", "A story call stays under 100,000 tokens");
  const neverAsked = (): StoryCheckNeverAsked => new StoryCheckNeverAsked(lineRefused());
  const money = (): TypedDomainError => new TypedDomainError("STORY_COST_ENVELOPE_REACHED", "The story has spent its envelope");
  const lineageOf = (ref: string): MakerLineage => Object.freeze({ ...CHECKER_LINEAGE, maker: ref.replace("provider", "maker"), provider_ref: ref });
  /** A backup dependency over named backups (each its own company): every pick asked for, and what each backup's check does. */
  function backups(script: Readonly<Record<string, () => unknown>>, order: readonly string[]) {
    const picks: Array<Record<string, unknown>> = [];
    const asked: string[] = [];
    const backupChecker: NonNullable<StoryLoopDependencies["backupChecker"]> = (input) => {
      picks.push({ ...input });
      const ref = order.find((candidate) => !(input.failedRefs ?? []).includes(candidate) && (input.counted !== true || candidate.endsWith(":counted")));
      if (ref === undefined) return null;
      return { providerRef: ref, check: async ({ round }) => {
        asked.push(ref);
        const failure = script[ref]?.();
        if (failure !== undefined) throw failure;
        return { artifactRef: `artifact:${ref}`, callSiteKey: backupCheckerCallSiteKey(storyCallSiteKey("CHECKER", round)), lineage: lineageOf(ref),
          verdict: SATISFIED };
      } };
    };
    return { backupChecker, picks, asked };
  }

  it("the watch: a call the line refused is never asked only with no reply and no try that failed otherwise", () => {
    const quiet = storyCheckerWatch();
    quiet.tried(lineRefused());
    expect(storyCheckNeverAsked(quiet.refusalOf(lineRefused()))).toBe(true);
    // A reply was read (a broken form, perhaps an objection), then the line refused its re-ask.
    const replied = storyCheckerWatch();
    replied.classify(() => undefined)();
    expect(storyCheckNeverAsked(replied.refusalOf(lineRefused()))).toBe(false);
    // The planned maker was refused for money, then the cheaper one the fallback tried was refused by the line.
    const moneyFirst = storyCheckerWatch();
    moneyFirst.tried(money());
    moneyFirst.tried(lineRefused());
    expect(storyCheckNeverAsked(moneyFirst.refusalOf(lineRefused()))).toBe(false);
    // Any other ending is given back as it was.
    const other = transportDied();
    expect(storyCheckerWatch().refusalOf(other)).toBe(other);
  });

  it("(1) the checker replied unusably and the backup was never asked: a checker was reached, so the loop ends FAILED", async () => {
    const double = recorder({ checkFails: () => contentRefused() });
    const backup = backups({ "provider:second": neverAsked }, ["provider:second"]);
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true, notCheckedWhen: storyCheckNeverAsked }, { ...double.deps, backupChecker: backup.backupChecker });
    expect(outcome).toMatchObject({ outcome: "FAILED", failureCode: "STORY_UNEXPECTED_ERROR", cause: "STORY_PATHS_INPUT_OVER_LIMIT" });
    expect(outcome).not.toHaveProperty("notChecked");
    // The unusable reply gave a signal (UNUSABLE); the backup kept out by the line then asked for a counted one, and none was left.
    expect(backup.picks.map((pick) => [pick.signal, pick.counted ?? null])).toEqual([["UNUSABLE", null], ["OVER_LINE", true]]);
  });

  it("(2) the checker's call met a money stop (its watch hands the line's refusal back as it was): never served not checked", async () => {
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true, notCheckedWhen: storyCheckNeverAsked }, recorder({ checkFails: () => lineRefused() }).deps);
    expect(outcome).toMatchObject({ outcome: "FAILED", failureCode: "STORY_UNEXPECTED_ERROR" });
    expect(await runStoryLoop({ maxRounds: 2, v4: true, notCheckedWhen: storyCheckNeverAsked }, recorder({ checkFails: () => money() }).deps))
      .toMatchObject({ outcome: "FAILED", failureCode: "STORY_ENVELOPE_EXHAUSTED" });
  });

  it("(3) the line kept the checker from the draft: a backup that counts the packet is asked first (OVER_LINE), and its check decides", async () => {
    const double = recorder({ checkFails: () => neverAsked() });
    const backup = backups({}, ["provider:plain", "provider:third:counted"]);
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true, notCheckedWhen: storyCheckNeverAsked }, { ...double.deps, backupChecker: backup.backupChecker });
    expect(outcome).toMatchObject({ outcome: "READY", body: storyFor(1), reservation: null, servedRound: 1 });
    expect(outcome.rounds).toEqual([expect.objectContaining({ round: 1, satisfied: true, checkerBackup: { signal: "OVER_LINE" },
      checker: expect.objectContaining({ lineage: lineageOf("provider:third:counted") }) })]);
    expect(backup.picks).toEqual([{ round: 1, writerRef: WRITER_LINEAGE.provider_ref, signal: "OVER_LINE", counted: true }]);
    expect(backup.asked).toEqual(["provider:third:counted"]);
  });

  it("a counted backup the line keeps out too: no checker was reached, so the paid draft is served not checked", async () => {
    const double = recorder({ checkFails: () => neverAsked() });
    const backup = backups({ "provider:third:counted": neverAsked }, ["provider:third:counted"]);
    const outcome = await runStoryLoop({ maxRounds: 2, v4: true, notCheckedWhen: storyCheckNeverAsked }, { ...double.deps, backupChecker: backup.backupChecker });
    expect(outcome).toMatchObject({ outcome: "READY_WITH_RESERVATION", reservation: STORY_NOT_CHECKED_RESERVATION, notChecked: true, servedRound: 1 });
    expect(backup.asked).toEqual(["provider:third:counted"]);
    expect(backup.picks.map((pick) => pick.failedRefs ?? [])).toEqual([[], ["provider:third:counted"]]);
  });

  it("a counted backup refused for money: a checker was reached, so the loop ends with the money stop, never not checked", async () => {
    const double = recorder({ checkFails: () => neverAsked() });
    const backup = backups({ "provider:third:counted": money }, ["provider:third:counted"]);
    expect(await runStoryLoop({ maxRounds: 2, v4: true, notCheckedWhen: storyCheckNeverAsked }, { ...double.deps, backupChecker: backup.backupChecker }))
      .toMatchObject({ outcome: "FAILED", failureCode: "STORY_ENVELOPE_EXHAUSTED" });
  });

  it("storyBackupCheckerOf: asked for a counted backup, it picks only among candidates whose vendor counts; with no such rule, none", () => {
    const member = (ref: string, maker: string) => Object.freeze({ provider: { call: async () => { throw new Error("unused"); } }, providerRef: ref, maker });
    const members = [member(WRITER_LINEAGE.provider_ref, WRITER_LINEAGE.maker), member(CHECKER_LINEAGE.provider_ref, CHECKER_LINEAGE.maker),
      member("provider:plain", "maker:plain"), member("provider:counted", "maker:counted")];
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const of = (counted?: (ref: string) => boolean) => storyBackupCheckerOf({ candidates: members, checkerRef: CHECKER_LINEAGE.provider_ref, step: "STORY",
      ...(counted === undefined ? {} : { counted }), log: (event, detail) => { logged.push({ event, detail }); },
      checkWith: () => async () => { throw new Error("unused"); } });
    const ask = { round: 1, writerRef: WRITER_LINEAGE.provider_ref, signal: "OVER_LINE" as const, counted: true as const };
    expect(of((ref) => ref === "provider:counted")(ask)?.providerRef).toBe("provider:counted");
    expect(of()(ask)).toBeNull();
    // Without `counted`, the first candidate of another company, as always.
    expect(of((ref) => ref === "provider:counted")({ round: 1, writerRef: WRITER_LINEAGE.provider_ref, signal: "UNUSABLE" })?.providerRef).toBe("provider:plain");
    expect(logged.map(({ event, detail }) => [event, detail.signal, detail.backupModel ?? detail.reason])).toEqual([
      ["STORY_CHECKER_BACKUP_USED", "OVER_LINE", "provider:counted"], ["STORY_CHECKER_BACKUP_UNAVAILABLE", "OVER_LINE", "NO_CANDIDATE"],
      ["STORY_CHECKER_BACKUP_USED", "UNUSABLE", "provider:plain"]]);
  });
});
