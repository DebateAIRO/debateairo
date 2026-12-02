// tests/unit/public-contribution-own-words.test.ts
// The publication check of a public dig reads, as what the person may have written, the dig's own question too: the words before its carried
// lines, which the person can edit in the dig's brief before Start. The check's sealed words are unchanged: `person_wrote` is its material.
import { describe, expect, it } from "vitest";
import { ownQuestionWordsOf } from "../../apps/runner/src/public-contribution.js";

describe("a dig's own question words for the publication check", () => {
  it("are the words before the first blank line; the carried lines (the earlier question, the person's answers, the note) are not", () => {
    expect(ownQuestionWordsOf("When could small reactors run here?\n\n“Should the town build nuclear?”\nWhich town? Ours.")).toBe("When could small reactors run here?");
    expect(ownQuestionWordsOf("  A question alone.  ")).toBe("A question alone.");
  });
  it("are nothing when the question was not read or is empty", () => {
    expect(ownQuestionWordsOf(undefined)).toBeNull();
    expect(ownQuestionWordsOf("   ")).toBeNull();
  });
});
