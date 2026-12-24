// tests/unit/run-failure-site.test.ts
// A failure says what and where (0254): the place in our program, the facts a failure carries to the task's catch, the code its
// work item records, and what each reader of that record does with a code it has never seen.
import { describe, expect, it } from "vitest";
import { TypedDomainError } from "@debateai/kernel";
import { RUN_STOPS_NOT_OURS } from "@debateai/battery";
import { packetWithPageTexts, type PromptPacket } from "@debateai/providers";
import { runFailureFactsOf, runnerFailureCodeOf, runnerTerminalFailureReason } from "../../apps/runner/src/index.js";
import {
  failurePlaceOf, failureSiteOf, logCodeOf, markFailureCall, markFailureCause, markFailureStep, markRefusedPrompt,
  runFailureSteps, trackingPathMarks
} from "../../apps/runner/src/failure-site.js";
import { failedRunContinuable, stopIsOurs, type RunContinueFacts } from "../../apps/api/src/run-continue.js";
import { runFailureKind } from "../../apps/ui/lib/v3/runFailure.js";

const ROOT = "/srv/debateai/dialectical-engine";
const WORDS = "Romania are 19 milioane de locuitori";

/** An error whose stack is exactly `frames` under its own header, as V8 writes one. */
function withStack(message: string, frames: readonly string[], name = "Error"): Error {
  const error = new Error(message);
  error.name = name;
  error.stack = [`${name}${message === "" ? "" : `: ${message}`}`, ...frames].join("\n");
  return error;
}

describe("the place in our program (failurePlaceOf)", () => {
  it("keeps our own frames only, as file:line function from apps/ or packages/ on, never a dependency's or a test's", () => {
    const error = withStack(WORDS, [
      `    at withText (${ROOT}/packages/providers/src/sent-form.ts:55:11)`,
      `    at Object.call (file://${ROOT}/apps/runner/src/index.ts:15480:7)`,
      `    at Pool.query (${ROOT}/node_modules/.pnpm/pg@8/node_modules/pg/lib/packages/client.js:10:1)`,
      `    at async Promise.all (index 0)`,
      `    at ${ROOT}/apps/runner/src/run-replay.ts:653:9`,
      `    at testCase (${ROOT}/tests/unit/x.test.ts:3:3)`
    ]);
    expect(failurePlaceOf(error)).toEqual([
      "packages/providers/src/sent-form.ts:55 withText",
      "apps/runner/src/index.ts:15480 Object.call",
      "apps/runner/src/run-replay.ts:653"
    ]);
  });

  it("never holds the message: not its words, and not a frame forged inside it", () => {
    const forged = `${WORDS}\n    at secretWords (${ROOT}/apps/runner/src/evil.ts:1:1)`;
    const error = withStack(forged, [`    at realFrame (${ROOT}/apps/runner/src/real.ts:7:2)`]);
    const place = failurePlaceOf(error);
    expect(place).toEqual(["apps/runner/src/real.ts:7 realFrame"]);
    expect(place.join("\n")).not.toContain("Romania");
    // A stack that does not hold its message where it stands (the message changed after the throw) gives no place at all.
    const changed = withStack("before", [`    at realFrame (${ROOT}/apps/runner/src/real.ts:7:2)`]);
    changed.message = forged;
    expect(failurePlaceOf(changed)).toEqual([]);
  });

  it("is bounded: at most 8 frames and 2 KiB together; a function name it would not keep leaves the file and line", () => {
    const many = withStack("x", Array.from({ length: 20 }, (_, index) => `    at step${index} (${ROOT}/apps/runner/src/a.ts:${index + 1}:1)`));
    expect(failurePlaceOf(many)).toHaveLength(8);
    const long = withStack("x", Array.from({ length: 8 }, (_, index) =>
      `    at ${"n".repeat(119)}${index} (${ROOT}/packages/${"d".repeat(150)}/src/file${index}.ts:1:1)`));
    const bounded = failurePlaceOf(long);
    expect(Buffer.byteLength(bounded.join("\n"), "utf8")).toBeLessThanOrEqual(2048);
    expect(bounded.length).toBeLessThan(8);
    const odd = withStack("x", [`    at weird"name (${ROOT}/apps/runner/src/a.ts:9:1)`]);
    expect(failurePlaceOf(odd)).toEqual(["apps/runner/src/a.ts:9"]);
  });

  it("reads a path from its first apps/ or packages/ folder, whatever comes before, and a very long odd location quickly", () => {
    const place = (location: string): readonly string[] => failurePlaceOf(withStack("x", [`    at f (${location}:3:1)`]));
    expect(place("apps/runner/src/a.ts")).toEqual(["apps/runner/src/a.ts:3 f"]);
    expect(place("/srv/site@r1/apps/runner/src/a.ts")).toEqual(["apps/runner/src/a.ts:3 f"]);
    expect(place("/srv/apps/site@r1/packages/db/src/a.ts")).toEqual(["packages/db/src/a.ts:3 f"]);
    expect(place("/srv/apps/apps/runner/src/a.ts")).toEqual(["apps/apps/runner/src/a.ts:3 f"]);
    expect(place("/srv/@apps/runner/src/a.ts")).toEqual([]);
    expect(place("/srv/apps/.ts")).toEqual([]);
    expect(place("/srv/apps/runner/src/a.txt")).toEqual([]);
    const started = performance.now();
    expect(place(`apps/${"/apps/".repeat(40_000)}@`)).toEqual([]);
    expect(place(`apps/${"/apps/".repeat(40_000)}a.ts`)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("gives none for an error with no stack, a thrown value that is no object, or no message and no frame of ours", () => {
    const bare = new Error("x");
    delete (bare as { stack?: string }).stack;
    expect(failurePlaceOf(bare)).toEqual([]);
    for (const thrown of ["a string", 42, null, undefined, { message: "plain object" }]) expect(failurePlaceOf(thrown)).toEqual([]);
    expect(failurePlaceOf(withStack("", [`    at f (${ROOT}/apps/runner/src/a.ts:2:1)`]))).toEqual(["apps/runner/src/a.ts:2 f"]);
  });

  it("finds the real place of a refusal thrown by our own check (a page reference the sent form cannot place)", () => {
    const ref = "web-extract-text:00000000-0000-4000-8000-000000000001";
    const packet: PromptPacket = { messages: [{ role: "system", content: `names ${ref}` }, { role: "user", content: "{}" }] };
    let thrown: unknown;
    try {
      packetWithPageTexts(packet, new Map([[ref, WORDS]]));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ code: "PROVIDER_PAGE_TEXT_UNPLACED" });
    const place = failurePlaceOf(thrown);
    expect(place[0]).toMatch(/^packages\/providers\/src\/sent-form\.ts:\d+ unplaced$/u);
    expect(place.join("\n")).not.toContain("Romania");
  });
});

describe("the facts a failure carries (failure-site.ts)", () => {
  it("the first place that knows a fact sets it; a later one does not overwrite it; a frozen error or a non-object stays as it is", () => {
    const error = new TypedDomainError("PROVIDER_PAGE_TEXT_UNPLACED", "x");
    markFailureCall(error, "JUDGE");
    markFailureCall(error, "WEB:read1:2:0");
    markFailureStep(error, { step: "ARGUING", pathRef: "a1" });
    markFailureStep(error, { step: "CHECKING", pathRef: "a2" });
    markRefusedPrompt(error, "00000000-0000-4000-8000-0000000000aa");
    markRefusedPrompt(error, "not an id");
    expect(failureSiteOf(error)).toEqual({ callSiteKey: "JUDGE", step: "ARGUING", pathRef: "a1", refusedPromptId: "00000000-0000-4000-8000-0000000000aa" });
    // The fact is no enumerable property: nothing that serialises the error sees it.
    expect(Object.keys(error)).toEqual(Object.keys(new TypedDomainError("PROVIDER_PAGE_TEXT_UNPLACED", "x")));
    const frozen = Object.freeze(new TypedDomainError("X_CODE", "x"));
    expect(() => markFailureCall(frozen, "JUDGE")).not.toThrow();
    expect(failureSiteOf(frozen).callSiteKey).toBeNull();
    markFailureCall("thrown text", "JUDGE");
    expect(failureSiteOf("thrown text")).toEqual({ callSiteKey: null, step: null, pathRef: null, refusedPromptId: null });
    // A key or step the records would not keep is not set.
    const odd = new Error("x");
    markFailureCall(odd, "has a blank");
    markFailureStep(odd, { step: "arguing", pathRef: "a\"1" });
    expect(failureSiteOf(odd)).toEqual({ callSiteKey: null, step: null, pathRef: null, refusedPromptId: null });
  });

  it("the step a run was in: a root's call or a path's panel names its path, any other call the step marked last", () => {
    const steps = runFailureSteps();
    const forwarded: string[] = [];
    const marks = trackingPathMarks({ step: (pathId, step) => { forwarded.push(`${pathId}:${step}`); }, point: () => undefined,
      found: () => undefined, settled: async () => undefined }, steps);
    expect(steps.at("JUDGE")).toEqual({ step: null, pathRef: null });
    marks.step("a1" as never, "FINDING_SOURCES");
    marks.step("a2" as never, "FINDING_SOURCES");
    steps.rootPaths(["a1", "a2", "a3"]);
    marks.step("a1" as never, "ARGUING");
    expect(forwarded).toEqual(["a1:FINDING_SOURCES", "a2:FINDING_SOURCES", "a1:ARGUING"]);
    expect(steps.at("JUDGE")).toEqual({ step: "ARGUING", pathRef: "a1" });
    expect(steps.at("JUDGE:seat:runnerUp")).toEqual({ step: "ARGUING", pathRef: "a1" });
    expect(steps.at("JUDGE:root:secondary")).toEqual({ step: "FINDING_SOURCES", pathRef: "a2" });
    expect(steps.at("JUDGE:root:2")).toEqual({ step: null, pathRef: "a3" });
    expect(steps.at("JUDGE:review-attack:root1:r2:p0")).toEqual({ step: "FINDING_SOURCES", pathRef: "a2" });
    expect(steps.at("PANEL:path:a2:anthropic")).toEqual({ step: "FINDING_SOURCES", pathRef: "a2" });
    expect(steps.at("PANEL:path:a2:r1:preview:claude-haiku-5-5:part2")).toEqual({ step: "FINDING_SOURCES", pathRef: "a2" });
    expect(steps.at("WEB:read1:2:0")).toEqual({ step: "ARGUING", pathRef: "a1" });
    expect(steps.at(null)).toEqual({ step: "ARGUING", pathRef: "a1" });
  });

  it("a failure's facts: the code, the step, the call, the place and the refused prompt; never the message", () => {
    const error = new TypedDomainError("PROVIDER_PAGE_TEXT_UNPLACED", WORDS);
    markFailureCall(error, "JUDGE");
    markFailureStep(error, { step: "ARGUING", pathRef: "a1" });
    const facts = runFailureFactsOf(error);
    expect(facts).toMatchObject({ code: "PROVIDER_PAGE_TEXT_UNPLACED", step: "ARGUING", pathRef: "a1", callSiteKey: "JUDGE", refusedPromptId: null });
    // Made in this test file, which is no place of ours: no frame.
    expect(facts.place).toEqual([]);
    expect(JSON.stringify(facts)).not.toContain("Romania");
  });

  it("one log code: a code-shaped typed code, a database state, else the class name, else UNTYPED; never the message", () => {
    expect(logCodeOf(new TypedDomainError("WEB_EVIDENCE_NOT_LIVE", WORDS))).toBe("WEB_EVIDENCE_NOT_LIVE");
    expect(logCodeOf(new TypedDomainError("has blanks", WORDS))).toBe("TYPED_DOMAIN_ERROR");
    expect(logCodeOf(Object.assign(new Error(WORDS), { code: "23505" }))).toBe("SQLSTATE_23505");
    expect(logCodeOf(new TypeError(WORDS))).toBe("TypeError");
    expect(logCodeOf(WORDS)).toBe("UNTYPED");
  });
});

describe("the code a work item records (runnerTerminalFailureReason)", () => {
  it("a known code, an unknown well-formed code, a malformed code and an untyped error", () => {
    expect(runnerTerminalFailureReason(new TypedDomainError("PROVIDER_CALL_FAILED", "x"))).toBe("RUNNER_EXECUTION_FAILED:PROVIDER_CALL_FAILED");
    // Today's failure: off the runner's fixed list, recorded by its own name now.
    expect(runnerTerminalFailureReason(new TypedDomainError("PROVIDER_PAGE_TEXT_UNPLACED", WORDS)))
      .toBe("RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED");
    // A code-shaped code that is on no list is the catch-all: only listed codes are stored (recorded-codes.ts).
    expect(runnerFailureCodeOf(new TypedDomainError("A_CODE_NO_LIST_KNOWS_1", "x"))).toBe("UNRECOGNIZED_DOMAIN_ERROR");
    for (const malformed of ["lower_case", "HAS BLANK", "NETOPIA_IPN_KEYS_INVALID:why", "X".repeat(65), "", "ÄCODE"]) {
      expect(runnerTerminalFailureReason(new TypedDomainError(malformed, WORDS)), malformed).toBe("RUNNER_EXECUTION_FAILED:UNRECOGNIZED_DOMAIN_ERROR");
    }
    expect(runnerTerminalFailureReason(new Error(WORDS))).toBe("RUNNER_EXECUTION_FAILED:ERROR");
    expect(runnerTerminalFailureReason(WORDS)).toBe("RUNNER_EXECUTION_FAILED:UNEXPECTED_ERROR");
  });
});

describe("each reader of terminal_reason, given a code it has never seen", () => {
  // A listed code that none of the readers names (today's failure's).
  const unseen = runnerTerminalFailureReason(new TypedDomainError("PROVIDER_PAGE_TEXT_UNPLACED", "x"));
  const unrecognized = "RUNNER_EXECUTION_FAILED:UNRECOGNIZED_DOMAIN_ERROR";
  const failed = (terminalReason: string): RunContinueFacts => ({ state: "FAILED", terminal_reason: terminalReason, content_live: true,
    waived: false, settled: false, paused: false, reopened: false, failed_continues: 0 });

  it("Continue (apps/api run-continue.ts): ours and continuable, as UNRECOGNIZED_DOMAIN_ERROR is", () => {
    expect(unseen).toBe("RUNNER_EXECUTION_FAILED:PROVIDER_PAGE_TEXT_UNPLACED");
    expect(stopIsOurs(unseen)).toBe(stopIsOurs(unrecognized));
    expect(stopIsOurs(unseen)).toBe(true);
    expect(failedRunContinuable(failed(unseen))).toBe(failedRunContinuable(failed(unrecognized)));
    expect(failedRunContinuable(failed(unseen))).toBe(true);
  });

  it("Continue: a wall now recorded by its own name is not ours, as the runner's retry already read it (INTERNAL_FUNDING_UNAVAILABLE)", () => {
    expect(RUN_STOPS_NOT_OURS.has("INTERNAL_FUNDING_UNAVAILABLE")).toBe(true);
    const wall = runnerTerminalFailureReason(new TypedDomainError("INTERNAL_FUNDING_UNAVAILABLE", "x"));
    expect(wall).toBe("RUNNER_EXECUTION_FAILED:INTERNAL_FUNDING_UNAVAILABLE");
    expect(stopIsOurs(wall)).toBe(false);
    expect(failedRunContinuable(failed(wall))).toBe(false);
  });

  it("the person's page (apps/ui runFailure.ts): the same sentence as UNRECOGNIZED_DOMAIN_ERROR, stopped partway", () => {
    expect(runFailureKind(unseen)).toBe(runFailureKind(unrecognized));
    expect(runFailureKind(unseen)).toBe("STOPPED");
    expect(runFailureKind(runnerTerminalFailureReason(new TypedDomainError("PROVIDER_PAGE_TEXT_UNPLACED", "x")))).toBe("STOPPED");
  });
});

describe("a general code of ours keeps the failure it wraps (markFailureCause)", () => {
  it("the row names the wrapped failure's recorded code, its place and its turn; the work item keeps the general code", () => {
    const cause = Object.assign(new Error("test: refused"), { code: "23514" });
    markFailureCall(cause, "JUDGE:defender:root0:r1:p0");
    const wrapped = new TypedDomainError("RUNNER_DISCLOSURE_PIPELINE_FAILED", "RUNNER_DISCLOSURE_PIPELINE_FAILED");
    markFailureCause(wrapped, cause, runnerFailureCodeOf(cause));
    const facts = runFailureFactsOf(wrapped);
    expect(facts.code).toBe("DEPENDENCY_SQL_23_INTEGRITY_CONSTRAINT");
    expect(facts.callSiteKey).toBe("JUDGE:defender:root0:r1:p0");
    expect(facts.place).toEqual(failurePlaceOf(cause));
    expect(runnerTerminalFailureReason(wrapped)).toBe("RUNNER_EXECUTION_FAILED:RUNNER_DISCLOSURE_PIPELINE_FAILED");
    // A wrapper of a wrapper keeps the first cause.
    const outer = new TypedDomainError("ANSWER_PERSIST_FAILED", "ANSWER_PERSIST_FAILED");
    markFailureCause(outer, wrapped, runnerFailureCodeOf(wrapped));
    expect(runFailureFactsOf(outer).code).toBe("DEPENDENCY_SQL_23_INTEGRITY_CONSTRAINT");
  });
});
