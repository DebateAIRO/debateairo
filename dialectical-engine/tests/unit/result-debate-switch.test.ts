// tests/unit/result-debate-switch.test.ts
// Intent first, part 2, Task 5: the runner's switch. A debate whose person asked to be given a thing (a stored answer marked `result`)
// asks the result wordings of Tasks 1-4 at every path call site: the list writers, the paths' web step, each path's opening, its round-1
// points (plan decision 2: never a reply, a defence, a scrutiny leg or a cross-reply), and each path's answer so far. The flag is read once
// per run from the stored step-2 lines, so a copy that resumes reads the same value; a dig and every run without paths keep false. The
// runner's own body is pinned as text, as tests/unit/runner-engine-wiring.test.ts pins it; the leg rule is a pure helper.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { purposeLinesAskForResult } from "@debateai/contract";
import { RESULT_LEG_SEALED_CONTRACTS, WEB_RESULT_SEALED_CONTRACTS } from "@debateai/judgement";
import { START_LIST_RESULT_SEALED_CONTRACTS } from "@debateai/map";
import { PATH_OUTCOME_RESULT_SEALED_CONTRACTS, RESULT_SEALED_CONTRACTS } from "@debateai/story";
import { ENGINE_SEALED_CONTRACT_IDS, engineSealedContracts } from "../../apps/runner/src/engine-contracts.js";
import { resultLegMark } from "../../apps/runner/src/result-debate.js";
import type { ShapeLegKind } from "../../apps/runner/src/shape-plan.js";

const RUNNER = readFileSync(new URL("../../apps/runner/src/index.ts", import.meta.url), "utf8");
/** The text of the runner from `start` to the first `end` after it. */
const sliceOf = (start: string, end: string): string => {
  const at = RUNNER.indexOf(start);
  expect(at, start).toBeGreaterThan(0);
  return RUNNER.slice(at, RUNNER.indexOf(end, at) + end.length);
};

describe("resultLegMark: only a result debate's round-1 point of a path takes the result wording", () => {
  const KINDS: readonly (ShapeLegKind | undefined)[] = ["POINT", "REPLY", "DEFENCE", "CROSS", undefined];

  it("a result debate's paths: POINT is marked; a reply, a defence, a cross-reply and a leg of no shape are not", () => {
    expect(resultLegMark(true, true, "POINT")).toBe(true);
    for (const kind of ["REPLY", "DEFENCE", "CROSS", undefined] as const) expect(resultLegMark(true, true, kind), String(kind)).toBeUndefined();
  });

  it("not a paths run, or not a result debate: no leg is marked, whatever its kind", () => {
    for (const kind of KINDS) {
      expect(resultLegMark(true, false, kind), String(kind)).toBeUndefined();
      expect(resultLegMark(false, true, kind), String(kind)).toBeUndefined();
      expect(resultLegMark(false, false, kind), String(kind)).toBeUndefined();
    }
  });
});

describe("the runner reads the flag once, from the stored lines, and hands it to every path call site", () => {
  it("one source of truth: false by default, set once right after the stored lines are read, never for a dig", () => {
    expect(RUNNER.split("let resultDebate = false;")).toHaveLength(2);
    expect(RUNNER.split(/\bresultDebate = (?!false)/u)).toHaveLength(2);
    expect(RUNNER).toContain(["      pathsPurposeLines = await purposeLinesOf(this.pool, run.runId);",
      "      resultDebate = pathsShape.pathsSource !== \"DIG_PICKS\" && purposeLinesAskForResult(pathsPurposeLines);"].join("\n"));
    // The flag is declared beside the stored lines, before the paths block: every closure below reads the one value.
    expect(RUNNER.indexOf("let resultDebate = false;")).toBeLessThan(RUNNER.indexOf("if (pathsShape !== null && shapeRun !== null) {"));
    expect(RUNNER.indexOf("let resultDebate = false;")).toBeGreaterThan(RUNNER.indexOf("let pathsPurposeLines: PurposeLines | null = null;"));
    // The helper reads only the stored answers' mark: lines without one (and a dig's none) are false.
    expect(purposeLinesAskForResult(null)).toBe(false);
    expect(purposeLinesAskForResult({ place: "Cluj" })).toBe(false);
  });

  it("the list writers (runBuiltMenu) and the paths' web step get the flag", () => {
    expect(sliceOf("const menu = await runBuiltMenu({", "});")).toContain("result: resultDebate });");
    expect(sliceOf("pathsMode: Object.freeze({", "}),")).toContain("result: resultDebate\n        }),");
  });

  it("each path's opening is marked in a result debate; a leg of no path is never", () => {
    const root = sliceOf("const rootLegOf = (rootIndex: number): JudgeLeg => {", "const position = shapePositions?.[rootIndex];");
    expect(root).toContain("return legWithWebSources({ kind: \"path-root\", ...pathRootLegMaterial(path), readingLevel, ...(resultDebate ? { result: true as const } : {}) },");
    expect(root.split("resultDebate")).toHaveLength(2);
  });

  it("an arguing leg is marked by resultLegMark over the run's paths and the leg's shape kind, and carries the mark only when it is set", () => {
    const argue = sliceOf("const argueLeg = async (", "callSiteKey: shapeLeg?.callSiteKey");
    expect(argue).toContain("const resultMark = resultLegMark(resultDebate, pathsRunPaths !== null, shapeLeg?.kind);");
    expect(argue).toContain("...(shapeLeg?.consideration != null ? { consideration: shapeLeg.consideration } : {}),");
    expect(argue).toContain("...(resultMark === undefined ? {} : { result: resultMark }) },");
    // The cross-replies go to their own leg before this one is built: they never read the mark.
    expect(argue.indexOf("if (shapeLeg?.kind === \"CROSS\") return argueShapeCross(shapeLeg, stage);")).toBeLessThan(argue.indexOf("resultLegMark("));
    expect(RUNNER.split("resultLegMark(")).toHaveLength(2);
  });

  it("each path's answer so far gets the flag", () => {
    expect(sliceOf("const pathOutcomesBase: Omit<PathOutcomesJob, \"paths\"> | null", "});")).toContain("result: resultDebate\n    });");
  });

  it("the flag reaches exactly these five sites and its one assignment", () => {
    // Declaration, assignment, menu, web step, opening, leg mark, answer so far.
    expect(RUNNER.match(/\bresultDebate\b/gu)).toHaveLength(7);
  });
});

describe("the seal: the result contracts are one block near the end of the engine seal, in the plan's order", () => {
  it("start list, the 20 legs, the web three, the outcome pair, contiguous, just before part 3a's fourteen (the last block)", () => {
    const block = [...START_LIST_RESULT_SEALED_CONTRACTS, ...RESULT_LEG_SEALED_CONTRACTS, ...WEB_RESULT_SEALED_CONTRACTS,
      ...PATH_OUTCOME_RESULT_SEALED_CONTRACTS];
    expect(block).toHaveLength(26);
    // Intent first, part 3a's block (the result's fourteen) is sealed after this one, last.
    const tail = RESULT_SEALED_CONTRACTS.length;
    expect(tail).toBe(14);
    expect(engineSealedContracts().slice(-block.length - tail, -tail)).toEqual(block);
    expect(engineSealedContracts().slice(-tail)).toEqual(RESULT_SEALED_CONTRACTS);
    expect(ENGINE_SEALED_CONTRACT_IDS.slice(-block.length - tail, -tail)).toEqual(block.map((contract) => contract.contractId));
    expect(ENGINE_SEALED_CONTRACT_IDS.at(-block.length - tail)).toBe("start.list.result.v1");
    expect(ENGINE_SEALED_CONTRACT_IDS.at(-tail - 1)).toBe("path.outcome-check.result.v1");
    // Each sealed once.
    expect(new Set(ENGINE_SEALED_CONTRACT_IDS).size).toBe(ENGINE_SEALED_CONTRACT_IDS.length);
  });
});
