// tests/unit/result-amounts.test.ts
// Intent first, part 3a, Task 4 (plan decision 7): THE AMOUNTS CHECK, code only. An amount is a run of digits in any script, each digit read
// as its value (so Arabic-Indic and Devanagari digits equal ASCII ones), compared as a WHOLE run: 500 is not found inside 1500, nor the
// reverse. Separators end a run (26-28 °C is 26 and 28). Numbers written as words are not checked. A line of the result's parts is listed
// when at least one of its runs is in none of the sources: the question line and the person's answers, every path's settled, line and
// summary, the root statements, the points and the page extracts given to the build. The stored result's list is computed last, at the
// store point, on the result as it is stored. Data made up.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEBATE_RESULT_LIMITS, DebateResultSchema, type DebateResult, type PathOutcome } from "@debateai/contract";
import type { PathId } from "@debateai/kernel";
import type { PathRewriteQuestion } from "../../apps/runner/src/path-rewrite-material.js";
import type { PathsDossierPath } from "../../apps/runner/src/paths-main-answer.js";
import { pathsResultMaterial, storeBuiltPathResult } from "../../apps/runner/src/paths-result.js";
import { amountRunsOf, unarguedAmountLines } from "../../apps/runner/src/result-amounts.js";
import { debateWebPacks, type WebPack } from "../../apps/runner/src/web-packs.js";

const resultOf = (...parts: string[][]): Pick<DebateResult, "parts"> =>
  Object.freeze({ parts: parts.map((lines, at) => Object.freeze({ heading: `Part ${String(at + 1)}`, lines })) });

describe("amountRunsOf: each run of digits, in any script, as ASCII digits", () => {
  it("reads Arabic-Indic and Devanagari digits as the ASCII digits of the same value", () => {
    expect(amountRunsOf("Flour: ٥٠٠ g")).toEqual(["500"]);
    expect(amountRunsOf("Flour: ५०० g")).toEqual(["500"]);
    expect(amountRunsOf("Flour: 500 g")).toEqual(["500"]);
    // Extended Arabic-Indic (Persian) and full-width digits too.
    expect(amountRunsOf("۱۲ ساعت")).toEqual(["12"]);
    expect(amountRunsOf("１８０度")).toEqual(["180"]);
  });

  it("reads each digit's own value where digit sets sit side by side (the mathematical digits: bold 5, double-struck 0, sans-serif 0)", () => {
    expect(amountRunsOf("\u{1D7D3}\u{1D7D8}\u{1D7E2}")).toEqual(["500"]);
  });

  it("ends a run at every other character: 26-28 °C is 26 and 28, 1,5 kg is 1 and 5, 1/2 cup is 1 and 2", () => {
    expect(amountRunsOf("Proof at 26-28 °C")).toEqual(["26", "28"]);
    expect(amountRunsOf("1,5 kg of flour")).toEqual(["1", "5"]);
    expect(amountRunsOf("1/2 cup, then 2.5 dl")).toEqual(["1", "2", "2", "5"]);
    expect(amountRunsOf("12 hours, then 12 more")).toEqual(["12", "12"]);
  });

  it("checks no number written as words, and finds nothing in a line without digits", () => {
    expect(amountRunsOf("twelve eggs and a pinch of salt")).toEqual([]);
    expect(amountRunsOf("")).toEqual([]);
  });
});

describe("unarguedAmountLines: the part lines with an amount nobody argued", () => {
  it("does not list an amount written in Arabic-Indic or Devanagari digits that a source holds in ASCII digits", () => {
    expect(unarguedAmountLines(resultOf(["Flour: ٥٠٠ g", "Flour: ५०० g"]), ["The path settled 500 g of flour."])).toEqual([]);
  });

  it("compares whole runs: 1500 is not found in a source holding only 500, nor 500 in one holding only 1500", () => {
    expect(unarguedAmountLines(resultOf(["Flour: 1500 g"]), ["Use 500 g of flour."])).toEqual(["Flour: 1500 g"]);
    expect(unarguedAmountLines(resultOf(["Flour: 500 g"]), ["Use 1500 g of flour."])).toEqual(["Flour: 500 g"]);
  });

  it("finds 26 and 28 of a range in sources that hold them apart", () => {
    expect(unarguedAmountLines(resultOf(["Proof at 26-28 °C"]), ["Keep it at 26 °C.", "Never above 28 °C."])).toEqual([]);
    expect(unarguedAmountLines(resultOf(["Proof at 26-28 °C"]), ["Keep it at 26 °C."])).toEqual(["Proof at 26-28 °C"]);
  });

  it("never lists a line with no digit, nor one whose number is written as a word", () => {
    expect(unarguedAmountLines(resultOf(["Mix the dough until smooth.", "Add twelve eggs."]), [])).toEqual([]);
  });

  it("lists a line holding one argued and one unargued amount", () => {
    expect(unarguedAmountLines(resultOf(["Bake 40 minutes at 180 °C"]), ["Bake at 180 °C."])).toEqual(["Bake 40 minutes at 180 °C"]);
  });

  it("lists the lines in the parts' order, each line once, never a heading", () => {
    const result = Object.freeze({ parts: [
      { heading: "Day 1: 3 steps", lines: ["Flour: 900 g", "Mix well.", "Sugar: 7 g"] },
      { heading: null, lines: ["Flour: 900 g", "Butter: 180 g"] }
    ] });
    expect(unarguedAmountLines(result, ["Butter: 180 g"])).toEqual(["Flour: 900 g", "Sugar: 7 g"]);
  });

  it("lists at most every line of every part, and the list stands in a stored result", () => {
    const lines = Array.from({ length: DEBATE_RESULT_LIMITS.linesPerPartMax }, (_line, at) => `Step ${String(at + 1)}: wait`);
    const parts = Array.from({ length: DEBATE_RESULT_LIMITS.partsMax }, () => lines);
    const listed = unarguedAmountLines(resultOf(...parts), []);
    expect(listed).toEqual(lines);
    expect(listed.length).toBeLessThanOrEqual(DEBATE_RESULT_LIMITS.partsMax * DEBATE_RESULT_LIMITS.linesPerPartMax);
    const stored: DebateResult = { parts: resultOf(...parts).parts, still_argued: [], not_argued: [], testing_changed: null,
      unargued_amount_lines: listed, builds_on: null, harm: false };
    expect(DebateResultSchema.safeParse(stored).success).toBe(true);
  });
});

/* ----------------------------------------------------------------- the sources, where the build's material is built */

const RUN = "44444444-4444-4444-8444-444444444444";
const QUESTION: PathRewriteQuestion = Object.freeze({ line: "Give me a panettone recipe for 6 people.", place: "Cluj, at 700 m", time: "this weekend, 2 days",
  purpose: "I have 1 kg of flour.", readingLevel: null, language: null });
const BRIEF = "A recipe with amounts for 3 loaves.";
const ready = (line: string, summary: string, settled?: string): PathOutcome => Object.freeze({
  state: "READY", text: { line, summary, fate: "HELD_UP" }, what_changed: [], view: null, trust: "SURE", rests_on: [],
  ...(settled === undefined ? {} : { settled })
}) as PathOutcome;
const point = (id: string, text: string) => Object.freeze({ id, text, onId: null, side: "for" as const, trust: "SURE", disputed: false });
const PATHS: readonly PathsDossierPath[] = Object.freeze([
  Object.freeze({ pathId: "b1" as PathId, rootNodeId: "root-1", title: "Path 1", question: "How long should it rise?", ownWords: ["I bake at 21 °C."],
    outcome: ready("Rise it for 14 hours.", "The arguing kept 15 of the steps.", "Flour: 500 g"),
    points: Array.from({ length: 8 }, (_point, at) => point(`n1-${String(at)}`, `Point holding ${String(101 + at)}.`)),
    sources: [{ pointId: "n1-0", site: "bakery.example", link: null, title: "Butter", quote: "Add 4 stages of butter.", line: null }] }),
  Object.freeze({ pathId: "b2" as PathId, rootNodeId: null, title: "Path 2", question: "Which flour has 13 grams of protein?", ownWords: [],
    outcome: null, points: [], sources: [] })
]);
const PACK: WebPack = Object.freeze({
  pathRef: "b1",
  pages: [Object.freeze({ pageId: "page-1", rank: 1, title: "Panettone at 99 grams", site: "bread.example", date: "2026-11-02", readDepth: "whole" as const })],
  extracts: [Object.freeze({ label: "S1-1", pageId: "page-1", quote: "Bake at 170 degrees." })]
});
const baseInput = Object.freeze({ runId: RUN, question: QUESTION, paths: PATHS, answerWords: 300, brief: BRIEF, harm: false, packs: null,
  rootStatements: ["The rise takes 16 hours."], tokenCount: undefined, log: () => undefined });

describe("ResultMaterial.amountSources: decision 7's sources, built where the build's material is", () => {
  it("holds the question line and the person's answers, each path's settled, line and summary, the root statements, the points and the page extracts", async () => {
    const material = await pathsResultMaterial({ ...baseInput, packs: debateWebPacks([PACK], [], RUN) });
    const runs = new Set(material!.amountSources.flatMap(amountRunsOf));
    for (const amount of ["6", "700", "2", "1", "3", "21", "500", "14", "15", "101", "108", "4", "13", "16", "170"]) expect(runs).toContain(amount);
    // A page's title is not an extract: only what the page says counts.
    expect(runs).not.toContain("99");
  });

  it("does not list a line whose amount is only in the person's question", async () => {
    const material = await pathsResultMaterial(baseInput);
    expect(unarguedAmountLines(resultOf(["Serves 6", "Flour: 500 g", "Butter: 180 g"]), material!.amountSources)).toEqual(["Butter: 180 g"]);
  });

  it("holds every point however the packet is cut: the check asks what was argued, not what fitted", async () => {
    // Eight long points, far over the packet's size: the material sent leaves points out, yet every point's amount still counts.
    const long = Object.freeze({ ...PATHS[0]!, points: Array.from({ length: 8 }, (_point, at) =>
      point(`n1-${String(at)}`, `Point holding ${String(201 + at)}. ${"knead ".repeat(7_000)}`)) });
    const material = await pathsResultMaterial({ ...baseInput, paths: [long, PATHS[1]!] });
    const sent = material!.fields.map((entry) => entry.content).join("\n");
    const markers = long.points.map((_entry, at) => `Point holding ${String(201 + at)}.`);
    expect(markers.filter((marker) => !sent.includes(marker)).length).toBeGreaterThan(0);
    expect(material!.amountSources).toEqual(expect.arrayContaining(long.points.map((entry) => entry.text)));
    expect(unarguedAmountLines(resultOf(["Rest it 208 minutes."]), material!.amountSources)).toEqual([]);
  });
});

describe("the store point: the list is computed last, on the result as it is stored", () => {
  const built: DebateResult = Object.freeze({ parts: [{ heading: null, lines: ["Flour: 500 g", "Butter: 180 g", "Mix well."] }], still_argued: [],
    not_argued: [], testing_changed: null, unargued_amount_lines: [], builds_on: null, harm: false });

  it("stores the result with the lines whose amounts nobody argued, and hands that stored result on", async () => {
    const written: DebateResult[] = [];
    const store = { recordPathResult: async (input: Readonly<{ runId: string; result: DebateResult }>) => { written.push(input.result); return "RECORDED" as const; },
      readPathResultRow: async () => ({ kind: "NONE" as const }) };
    const stored = await storeBuiltPathResult({ runId: RUN, built, amountSources: ["The path settled 500 g of flour."], store, log: () => undefined });
    expect(written).toEqual([{ ...built, unargued_amount_lines: ["Butter: 180 g"] }]);
    expect(stored).toEqual(written[0]);
  });

  it("the runner stores what it built through it, with the build's sources; a result read back is never checked again", () => {
    const index = readFileSync(new URL("../../apps/runner/src/index.ts", import.meta.url), "utf8");
    expect(index).toContain("pathsResult = await storeBuiltPathResult({ runId: run.runId, built: pathsResultBuilt, amountSources: pathsResultSources,");
    expect(index).toContain("pathsResultSources = built?.material.amountSources ?? [];");
    expect(index).not.toContain("unarguedAmountLines(");
  });
});
