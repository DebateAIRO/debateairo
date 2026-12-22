// tests/unit/paths-result.test.ts
// Intent first, part 3a: what is left of THE RESULT a release before the end game wrote beside its answer, for the debates that have one: its
// call sites' names, roles and thinking steps, the contract's one-line rule, and the size its row holds. A first answer has no result any more
// (tests/unit/end-game-run.test.ts); the result built again after a dig is in result-after-dig, its repair in result-known-to-writers.
import { describe, expect, it } from "vitest";
import { DEBATE_RESULT_LIMITS, DebateResultSchema, type DebateResult } from "@debateai/contract";
import { lengthCallStepOf } from "@debateai/kernel";
import { previewThinkingStepOf } from "@debateai/providers";
import { callPlaceOf } from "@debateai/serve";
import { RESULT_CALL_SITE_PREFIX, resultCallSiteKey, resultCallSiteRole } from "@debateai/story";
import { PATH_RESULT_PLAIN_MAX, pathResultFitsRow } from "../../apps/runner/src/paths-result.js";

/* ----------------------------------------------------------------- the call sites */

describe("the result's call sites", () => {
  it("are RESULT:BUILD, RESULT:TEST:<1-3> and RESULT:REPAIR:<1-2>; the build and a repair write, a tester checks", () => {
    expect(RESULT_CALL_SITE_PREFIX).toBe("RESULT:");
    expect([resultCallSiteKey("BUILD"), resultCallSiteKey("TEST", 1), resultCallSiteKey("TEST", 3), resultCallSiteKey("REPAIR", 1),
      resultCallSiteKey("REPAIR", 2)]).toEqual(["RESULT:BUILD", "RESULT:TEST:1", "RESULT:TEST:3", "RESULT:REPAIR:1", "RESULT:REPAIR:2"]);
    for (const [site, n] of [["BUILD", 1], ["TEST", 0], ["TEST", 4], ["TEST", undefined], ["REPAIR", 3], ["REPAIR", 1.5]] as const) {
      expect(() => resultCallSiteKey(site, n), `${site} ${String(n)}`).toThrow(expect.objectContaining({ code: "RESULT_CALL_SITE_INVALID" }));
    }
    expect(resultCallSiteRole("RESULT:BUILD")).toBe("SYNTHESIZER");
    expect(resultCallSiteRole("RESULT:REPAIR:2")).toBe("SYNTHESIZER");
    expect(resultCallSiteRole("RESULT:TEST:1")).toBe("EVALUATOR");
    for (const key of ["RESULT:TEST:4", "RESULT:BUILD:1", "RESULT:REPAIR", "COMPOSER:SYNTHESIZER:INITIAL:1"]) expect(resultCallSiteRole(key), key).toBeNull();
  });

  const SITES = ["RESULT:BUILD", "RESULT:TEST:1", "RESULT:TEST:3", "RESULT:REPAIR:1", "RESULT:REPAIR:2"] as const;

  it("run at the answer's thinking steps, count as the answer's calls on the page, and have no length step", () => {
    expect(SITES.map((key) => previewThinkingStepOf({ callSiteKey: key, lane: "served" }))).toEqual(["answer_writer", "answer_checker", "answer_checker",
      "answer_writer", "answer_writer"]);
    expect(previewThinkingStepOf({ callSiteKey: "RESULT:TEST:4", lane: "served" })).toBeNull();
    for (const key of SITES) {
      expect(callPlaceOf(key, () => null), key).toMatchObject({ kind: "ANSWER", pathAt: null });
      expect(lengthCallStepOf(key), key).toBeNull();
      expect(lengthCallStepOf(key, "served"), key).toBeNull();
    }
  });
});

describe("the result's one-line rule (contract)", () => {
  it("refuses a line break of any kind inside a heading, a line or an item of the two lists: LF, CR, VT, FF, NEL, LS and PS", () => {
    const base = { parts: [{ heading: "Ingredients", lines: ["Flour: 500 g"] }], still_argued: [], not_argued: [], testing_changed: null,
      unargued_amount_lines: [], builds_on: null, harm: false };
    expect(DebateResultSchema.safeParse(base).success).toBe(true);
    for (const breaker of ["\n", "\r", "\u000B", "\u000C", "\u0085", "\u2028", "\u2029"]) {
      const text = `Flour${breaker}500 g`;
      expect(DebateResultSchema.safeParse({ ...base, parts: [{ heading: text, lines: ["Flour: 500 g"] }] }).success, JSON.stringify(breaker)).toBe(false);
      expect(DebateResultSchema.safeParse({ ...base, parts: [{ heading: null, lines: [text] }] }).success, JSON.stringify(breaker)).toBe(false);
      expect(DebateResultSchema.safeParse({ ...base, still_argued: [text] }).success, JSON.stringify(breaker)).toBe(false);
      expect(DebateResultSchema.safeParse({ ...base, not_argued: [text] }).success, JSON.stringify(breaker)).toBe(false);
    }
  });
});


/* ----------------------------------------------------------------- Task 2 follow-ups (review of Task 2) */

/** The bytes `pathResultFitsRow` measures: the result with every line of its parts listed as unargued. */
const rowBytesOf = (result: DebateResult): number =>
  Buffer.byteLength(JSON.stringify({ ...result, unargued_amount_lines: result.parts.flatMap((part) => part.lines) }), "utf8");
const lineOf = (at: number, length: number): string => `${String(at)}. ${"Knead the dough and let it rest. ".repeat(13)}`.slice(0, length).trimEnd();

/** A result with no testing change and no pages whose measured bytes are exactly `target`: lines, then one not-argued item. */
function resultOfBytes(target: number): DebateResult {
  const lines: string[] = [];
  const make = (items: string[], item: string): DebateResult => ({
    parts: Array.from({ length: Math.ceil(items.length / DEBATE_RESULT_LIMITS.linesPerPartMax) }, (_part, at) => ({ heading: null,
      lines: items.slice(at * DEBATE_RESULT_LIMITS.linesPerPartMax, (at + 1) * DEBATE_RESULT_LIMITS.linesPerPartMax) })),
    still_argued: [], not_argued: [item], testing_changed: null, unargued_amount_lines: [], builds_on: null, harm: false });
  while (rowBytesOf(make([...lines, lineOf(lines.length, DEBATE_RESULT_LIMITS.lineMaxChars)], "x")) <= target - DEBATE_RESULT_LIMITS.listItemMaxChars) {
    lines.push(lineOf(lines.length, DEBATE_RESULT_LIMITS.lineMaxChars));
  }
  for (let length = 1; length <= DEBATE_RESULT_LIMITS.lineMaxChars; length += 1) {
    const withLine = [...lines, lineOf(lines.length, length)];
    const room = target - rowBytesOf(make(withLine, "x"));
    if (room >= 0 && room < DEBATE_RESULT_LIMITS.listItemMaxChars - 1) {
      const exact = make(withLine, "x".repeat(room + 1));
      if (rowBytesOf(exact) !== target) throw new Error("test: the size helper missed its target");
      return exact;
    }
  }
  throw new Error("test: the size helper found no size");
}

describe("Task 2 follow-up 1: a result too large to store is never used", () => {
  it("PATH_RESULT_PLAIN_MAX is the row's 262144 bytes as base64 holds them, less 1 KiB for the envelope", () => {
    expect(PATH_RESULT_PLAIN_MAX).toBe(Math.floor(262_144 * 3 / 4) - 1024);
  });

  it("measures the result with every part line listed as unargued: exactly at the line fits, one byte over does not", () => {
    const at = resultOfBytes(PATH_RESULT_PLAIN_MAX);
    expect(DebateResultSchema.safeParse(at).success).toBe(true);
    expect(pathResultFitsRow(at)).toBe(true);
    expect(pathResultFitsRow(resultOfBytes(PATH_RESULT_PLAIN_MAX + 1))).toBe(false);
  });
});
