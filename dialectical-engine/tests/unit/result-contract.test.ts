// Intent first, part 3a, Task 1: the result a debate hands the person (DebateResult), its text as the AIs read it, and where it rides:
// the served answer, the public page, a report version and a public report version, each optional and last, so every value stored or
// served before it parses unchanged. Data is made up.
import { describe, expect, it } from "vitest";
import {
  AnswerSchema, DEBATE_RESULT_LIMITS, DebateResultSchema, InvestigationReportVersionSchema, PublicDebateSchema, PublicReportVersionSchema,
  debateResultText, type DebateResult
} from "../../packages/contract/src/index.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";

/** The spec's panettone (§5, "The finished page, top"), as data, with its pages. */
const PANETTONE: DebateResult = {
  parts: [
    { heading: "First dough (evening, about 12 hours at 26-28 °C)", lines: ["Strong flour: 500 g", "Starter: 150 g", "Water: 200 g", "Sugar: 90 g",
      "Yolks: 5"] },
    { heading: "Second dough (morning)", lines: ["Strong flour: 120 g", "Butter: 160 g", "Candied orange: 150 g", "Raisins: 150 g"] },
    { heading: "Schedule", lines: ["Mix the first dough at 8 pm.", "Mix the second dough when the first has tripled."] },
    { heading: "Baking and cooling", lines: ["Bake at 170 °C for 50 minutes.", "Hang upside down for 8 hours."] }
  ],
  still_argued: ["the yolk level; the lower figure is used"],
  not_argued: ["the salt", "the vanilla"],
  testing_changed: "The butter was lowered after an objection that the richer dough collapses in a home oven.",
  unargued_amount_lines: ["Raisins: 150 g"],
  builds_on: [{ title: "Panettone, step by step", site: "example.org", link: "https://example.org/panettone" },
    { title: null, site: "bakers.example", link: null }],
  harm: false
};
/** A Free result: no page was given to the build ("own knowledge"), on a question marked as able to harm. */
const FREE: DebateResult = {
  parts: [{ heading: null, lines: ["Walk 30 minutes a day.", "Stop if your chest hurts."] }],
  still_argued: [], not_argued: [], testing_changed: null, unargued_amount_lines: [], builds_on: null, harm: true
};

describe("the result's shape", () => {
  it("has the plan's limits", () => {
    expect(DEBATE_RESULT_LIMITS).toEqual({ partsMax: 12, linesPerPartMax: 60, lineMaxChars: 400, headingMaxChars: 120, listMax: 12,
      listItemMaxChars: 600, testingChangedMaxChars: 1200, buildsOnMax: 12 });
    expect(Object.isFrozen(DEBATE_RESULT_LIMITS)).toBe(true);
  });

  it("takes the spec's panettone and a Free result as they are", () => {
    expect(DebateResultSchema.parse(PANETTONE)).toEqual(PANETTONE);
    expect(DebateResultSchema.parse(FREE)).toEqual(FREE);
    expect(DebateResultSchema.parse({ ...FREE, builds_on: [] })).toEqual({ ...FREE, builds_on: [] });
  });

  it("refuses no part, a part with no line, a line or a heading with a line break, 13 parts, and any member it does not name", () => {
    const part = PANETTONE.parts[0]!;
    for (const bad of [
      { ...PANETTONE, parts: [] },
      { ...PANETTONE, parts: [{ heading: "Dough", lines: [] }] },
      { ...PANETTONE, parts: [{ heading: null, lines: ["Strong flour: 500 g\nStarter: 150 g"] }] },
      { ...PANETTONE, parts: [{ heading: null, lines: ["Strong flour:\r500 g"] }] },
      { ...PANETTONE, parts: [{ heading: "First dough\nevening", lines: ["Strong flour: 500 g"] }] },
      { ...PANETTONE, parts: Array.from({ length: 13 }, () => part) },
      { ...PANETTONE, parts: [{ heading: null, lines: ["x".repeat(401)] }] },
      { ...PANETTONE, parts: [{ ...part, note: "x" }] },
      { ...PANETTONE, extra: true },
      { ...PANETTONE, builds_on: [{ title: null, site: "example.org", link: "ftp://example.org/a" }] },
      { ...PANETTONE, testing_changed: "" }
    ]) expect(DebateResultSchema.safeParse(bad).success, JSON.stringify(bad).slice(0, 120)).toBe(false);
    expect(DebateResultSchema.safeParse({ ...PANETTONE, parts: Array.from({ length: 12 }, () => part) }).success).toBe(true);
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

describe("the result as the AIs read it", () => {
  it("is each part's heading then its lines, a blank line between parts, then the two lists; nothing else", () => {
    expect(debateResultText(PANETTONE)).toBe([
      "First dough (evening, about 12 hours at 26-28 °C)", "Strong flour: 500 g", "Starter: 150 g", "Water: 200 g", "Sugar: 90 g", "Yolks: 5", "",
      "Second dough (morning)", "Strong flour: 120 g", "Butter: 160 g", "Candied orange: 150 g", "Raisins: 150 g", "",
      "Schedule", "Mix the first dough at 8 pm.", "Mix the second dough when the first has tripled.", "",
      "Baking and cooling", "Bake at 170 °C for 50 minutes.", "Hang upside down for 8 hours.", "",
      "Still argued:", "the yolk level; the lower figure is used", "",
      "Not argued in this debate:", "the salt", "the vanilla"
    ].join("\n"));
    expect(debateResultText(FREE)).toBe("Walk 30 minutes a day.\nStop if your chest hurts.");
    for (const word of ["example.org", "Raisins: 150 g\n\nStill", "butter was lowered"]) expect(debateResultText(PANETTONE)).not.toContain(word);
  });
});

describe("where the result rides: optional and last", () => {
  it("the served answer: an old one parses unchanged, one with a result too", () => {
    const old = buildFairShapedAnswer();
    expect(AnswerSchema.parse(old)).toEqual(old);
    expect(AnswerSchema.parse({ ...old, result: PANETTONE })).toEqual({ ...old, result: PANETTONE });
    expect(AnswerSchema.safeParse({ ...old, result: { ...PANETTONE, parts: [] } }).success).toBe(false);
    expect(Object.keys(AnswerSchema.shape).at(-1)).toBe("result");
  });

  it("the public page: an old one parses unchanged, one with a result too", () => {
    const page = seedPublicDebates()[0]!;
    expect(PublicDebateSchema.parse(page)).toEqual(page);
    expect(PublicDebateSchema.parse({ ...page, result: FREE })).toEqual({ ...page, result: FREE });
    expect(Object.keys(PublicDebateSchema.shape).at(-1)).toBe("result");
  });

  it("a finished report version and a public report version: an old one parses unchanged, one with a result too", () => {
    const finished = { report_version: 2, closed_at: "2026-12-21T09:00:00.000Z", state: "READY", written_at: "2026-12-21T09:10:00.000Z",
      answer: { segments: ["Bake the lower-yolk version first."] }, story: null, sources: [], shortened: false };
    expect(InvestigationReportVersionSchema.parse(finished)).toEqual(finished);
    expect(InvestigationReportVersionSchema.parse({ ...finished, result: PANETTONE })).toEqual({ ...finished, result: PANETTONE });
    expect(InvestigationReportVersionSchema.parse({ ...finished, state: "READY_WITH_RESERVATION", result: FREE }))
      .toEqual({ ...finished, state: "READY_WITH_RESERVATION", result: FREE });
    // Only a finished version carries one.
    expect(InvestigationReportVersionSchema.safeParse({ report_version: 2, closed_at: finished.closed_at, state: "WRITING", waiting_for_digs: 0,
      result: FREE }).success).toBe(false);
    const shown = { report_version: 1, written_at: "2026-12-21T09:10:00.000Z", writer: "Quiet Heron",
      answer: { segments: ["Bake the lower-yolk version first."] }, story: null, sources: [], shortened: false };
    expect(PublicReportVersionSchema.parse(shown)).toEqual(shown);
    expect(PublicReportVersionSchema.parse({ ...shown, result: PANETTONE })).toEqual({ ...shown, result: PANETTONE });
    expect(Object.keys(PublicReportVersionSchema.shape).at(-1)).toBe("result");
  });
});
