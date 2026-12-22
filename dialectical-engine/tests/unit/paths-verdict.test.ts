/**
 * V4 start step, Task 44 (spec 2026-11-03 §4.3 "After Start", the main answer): the label of a path run. No judge picks a
 * winner on a debate with chosen paths; its label comes from the main answer's trust word, which code sets from the
 * evidence (Task 15's `mainAnswerTrustWordOf`). The record has the judges' shape (rung 5, no basis absence, no marks)
 * with one of five path triggers of its own; the judges' verdict keeps its six. No new served-root rule: 0121 is
 * untouched.
 */
import { describe, expect, expectTypeOf, it } from "vitest";
import { TRUST_WORDS, type TrustWord } from "@debateai/contract";
import {
  ENGINE_VERDICT_TRIGGERS, PATHS_VERDICT_TRIGGERS, verdictDerivationOfPaths,
  type EngineVerdictTrigger, type JudgesVerdict, type VerdictLabelDerivation
} from "@debateai/serve";

const record = (label: VerdictLabelDerivation["label"], trigger: VerdictLabelDerivation["trigger"]) =>
  ({ label, rung: 5, trigger, basisAbsence: [], marks: [] });

describe("the label of a path run", () => {
  it("comes from the main answer's trust word", () => {
    expect(verdictDerivationOfPaths("SURE")).toEqual(record("SUPPORTED", "PATHS_MAIN_SURE"));
    expect(verdictDerivationOfPaths("SURE_FOR_CASE")).toEqual(record("SUPPORTED", "PATHS_MAIN_SURE_FOR_CASE"));
    expect(verdictDerivationOfPaths("STILL_ARGUED")).toEqual(record("CONTESTED", "PATHS_MAIN_STILL_ARGUED"));
    expect(verdictDerivationOfPaths("DIDNT_HOLD")).toEqual(record("UNSUPPORTED", "PATHS_MAIN_DIDNT_HOLD"));
  });

  it("is a close call when no trust word could be set", () => {
    expect(verdictDerivationOfPaths(null)).toEqual(record("CONTESTED", "PATHS_MAIN_UNSETTLED"));
  });

  it("reads every trust word, never SPLIT, and is frozen", () => {
    const words: readonly (TrustWord | null)[] = [...TRUST_WORDS, null];
    const derivations = words.map((word) => verdictDerivationOfPaths(word));
    // One trigger per word and one for no word; the last trigger is the one-company cap's (below).
    expect(derivations.map((derivation) => derivation.trigger)).toEqual(PATHS_VERDICT_TRIGGERS.slice(0, 5));
    expect(derivations.map((derivation) => derivation.label)).not.toContain("SPLIT");
    for (const derivation of derivations) {
      expect(Object.isFrozen(derivation)).toBe(true);
      expect(Object.isFrozen(derivation.basisAbsence)).toBe(true);
      expect(Object.isFrozen(derivation.marks)).toBe(true);
    }
  });

  it("has six path triggers of its own (five words and the one-company cap); the judges keep their six", () => {
    expect(PATHS_VERDICT_TRIGGERS).toEqual(["PATHS_MAIN_SURE", "PATHS_MAIN_SURE_FOR_CASE", "PATHS_MAIN_STILL_ARGUED",
      "PATHS_MAIN_DIDNT_HOLD", "PATHS_MAIN_UNSETTLED", "PATHS_ONE_COMPANY"]);
    expect(Object.isFrozen(PATHS_VERDICT_TRIGGERS)).toBe(true);
    expect(ENGINE_VERDICT_TRIGGERS).toHaveLength(6);
    expect(PATHS_VERDICT_TRIGGERS.filter((trigger) => (ENGINE_VERDICT_TRIGGERS as readonly string[]).includes(trigger))).toEqual([]);
    expectTypeOf<JudgesVerdict["trigger"]>().toEqualTypeOf<typeof ENGINE_VERDICT_TRIGGERS[number]>();
    expectTypeOf<EngineVerdictTrigger>()
      .toEqualTypeOf<typeof ENGINE_VERDICT_TRIGGERS[number] | typeof PATHS_VERDICT_TRIGGERS[number]>();
  });
});

/**
 * The quality limit of a one-company debate: no AI from another company checked it, so it is never "Clear answer". A word that
 * would give SUPPORTED gives CONTESTED, with its own trigger; every other word keeps its label and trigger. Without the flag
 * (false or absent, as every caller passes today) the rule is the one above, word for word.
 */
describe("the label of a one-company path run", () => {
  it("is never SUPPORTED: Sure and Sure for the case named give Close call (PATHS_ONE_COMPANY)", () => {
    expect(verdictDerivationOfPaths("SURE", true)).toEqual(record("CONTESTED", "PATHS_ONE_COMPANY"));
    expect(verdictDerivationOfPaths("SURE_FOR_CASE", true)).toEqual(record("CONTESTED", "PATHS_ONE_COMPANY"));
    const labels = [...TRUST_WORDS, null].map((word) => verdictDerivationOfPaths(word, true).label);
    expect(labels).not.toContain("SUPPORTED");
    expect(Object.isFrozen(verdictDerivationOfPaths("SURE", true))).toBe(true);
  });

  it("keeps every other word's label and trigger", () => {
    expect(verdictDerivationOfPaths("STILL_ARGUED", true)).toEqual(record("CONTESTED", "PATHS_MAIN_STILL_ARGUED"));
    expect(verdictDerivationOfPaths("DIDNT_HOLD", true)).toEqual(record("UNSUPPORTED", "PATHS_MAIN_DIDNT_HOLD"));
    expect(verdictDerivationOfPaths(null, true)).toEqual(record("CONTESTED", "PATHS_MAIN_UNSETTLED"));
  });

  it("without the flag, false or absent, every word gives what it gave before", () => {
    for (const word of [...TRUST_WORDS, null]) {
      expect(verdictDerivationOfPaths(word, false), String(word)).toEqual(verdictDerivationOfPaths(word));
    }
    expect(verdictDerivationOfPaths("SURE", false)).toEqual(record("SUPPORTED", "PATHS_MAIN_SURE"));
  });
});
