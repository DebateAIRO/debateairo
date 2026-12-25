// tests/unit/planned-stops.test.ts
// A PLANNED STOP IS KNOWN EVERYWHERE OR NOWHERE (apps/runner/src/planned-stops.ts). A copy that ends by one leaves its debate held for a
// later copy. A place that did not know the stop would mark the debate as failed, or take the stop for the failure of one AI. So every
// place reads the one list: this file names each place, and fails when one of them goes back to a list of its own.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TypedDomainError } from "@debateai/kernel";
import { monthPausedStop } from "../../apps/runner/src/month-pause.js";
import {
  isPlannedStop, isPlannedStopResult, PLANNED_STOP_CODES, PLANNED_STOPS, plannedStopOf
} from "../../apps/runner/src/planned-stops.js";
import { RECORDED_CODES } from "../../apps/runner/src/recorded-codes.js";
import { withoutComments } from "../support/source-text.js";

const RUNNER = "apps/runner/src";
const read = (path: string): string => readFileSync(join(process.cwd(), path), "utf8");
const code = (file: string): string => withoutComments(read(join(RUNNER, file)));
/** The diagnostic alphabet between its two marks, which another program reads as text. */
const alphabetOf = (path: string): string => {
  const source = read(path);
  return source.slice(source.indexOf("const KNOWN_DOMAIN_CODES"), source.indexOf("]);", source.indexOf("const KNOWN_DOMAIN_CODES")));
};

describe("the list itself", () => {
  it("holds the month's limit, by its code and by what the task answers", () => {
    expect(PLANNED_STOPS).toEqual([{ code: "RUN_MONTH_PAUSED", result: "MONTH_PAUSED" }]);
    expect(PLANNED_STOP_CODES).toEqual(["RUN_MONTH_PAUSED"]);
    expect(plannedStopOf(monthPausedStop())).toEqual({ code: "RUN_MONTH_PAUSED", result: "MONTH_PAUSED" });
    expect(isPlannedStop(monthPausedStop())).toBe(true);
    expect(isPlannedStopResult("MONTH_PAUSED")).toBe(true);
  });

  it("knows a stop by our own typed error alone, and no other stop of a copy is one", () => {
    expect(isPlannedStop({ code: "RUN_MONTH_PAUSED" })).toBe(false);
    expect(isPlannedStop(new Error("RUN_MONTH_PAUSED"))).toBe(false);
    for (const other of ["RUNNER_CLAIM_LOST", "RUNNER_TIME_LIMIT_REACHED", "RUNNER_RETIRING", "RUN_BACK_IN_LINE", "RUN_HANDOVER_IMPOSSIBLE"]) {
      expect(isPlannedStop(new TypedDomainError(other, "x")), other).toBe(false);
    }
    for (const kind of ["NO_WORK", "COMPLETED", "TERMINAL_FAILED", "BACK_IN_LINE"]) expect(isPlannedStopResult(kind), kind).toBe(false);
  });
});

/** Every place that tells a planned stop from a failure, by the words around it. `times`: how often that text stands in the file. */
const PLACES: readonly Readonly<{ place: string; file: string; reads: RegExp; times: number }>[] = [
  { place: "a review's failure: rethrown", file: "index.ts", times: 1,
    reads: /const REVIEW_RETHROWN_CODES: readonly string\[\] = Object\.freeze\(\[[^\]]*\.\.\.PLANNED_STOP_CODES,/gu },
  { place: "the stops that end this copy", file: "index.ts", times: 1,
    reads: /function keepAliveStop\(error: unknown\): boolean \{[^}]*\|\| isPlannedStop\(error\)/gu },
  { place: "the task goes on when the person was quicker than the stop", file: "index.ts", times: 1,
    reads: /if \(!isPlannedStopResult\(result\.kind\) \|\| task\?\.signal\?\.aborted === true/gu },
  { place: "the calls already sent are waited for", file: "index.ts", times: 1,
    reads: /if \(isPlannedStop\(error\) && callLane !== undefined\) \{\s*callLane\.stop\(\);\s*await callsLanded\(callLane\.drained\(\)\);/gu },
  { place: "a path's chain", file: "index.ts", times: 1,
    reads: /endsRun: \(error: unknown\) => endsThisCopy\(error\) \|\| keepAliveStop\(error\) \|\| isPlannedStop\(error\) \|\| namedCodeDefect\(error\)/gu },
  { place: "the thing asked for", file: "index.ts", times: 1,
    reads: /const endsCopy = \(error: unknown\): boolean => endsThisCopy\(error\) \|\| keepAliveStop\(error\) \|\| isPlannedStop\(error\);/gu },
  { place: "the main answer", file: "index.ts", times: 1,
    reads: /if \(endsThisCopy\(error\) \|\| keepAliveStop\(error\) \|\| isPlannedStop\(error\)\) throw error;/gu },
  { place: "the claim is given back and the task ends without a failure", file: "index.ts", times: 1,
    reads: /const plannedStop = plannedStopOf\(error\);\s*if \(plannedStop === null\) throw error;\s*keepAlive\.stop\(\);\s*const released = await this\.#work\.releaseClaim\([\s\S]{0,400}?event: plannedStop\.result,[\s\S]{0,80}?return \{ kind: plannedStop\.result \};/gu },
  { place: "what the task may answer", file: "index.ts", times: 1, reads: /\| \{ readonly kind: PlannedStopResult \}/gu },
  { place: "the task's catch leaves the work item alone", file: "index.ts", times: 1,
    reads: /const LEAVES_WORK_ITEM_ALONE: ReadonlySet<string> = new Set\(\[[^\]]*\.\.\.PLANNED_STOP_CODES,/gu },
  { place: "an AI's turn is never skipped for it", file: "own-error-skip.ts", times: 1,
    reads: /const STAYS_AS_IT_IS: ReadonlySet<string> = new Set\(\[[^\]]*\.\.\.PLANNED_STOP_CODES,/gu },
  { place: "the web step's work", file: "web-step.ts", times: 1,
    reads: /const stopperOf = [^\n]*=> isPlannedStop\(error\) \|\| input\.abandon\?\.\(error\) === true;/gu },
  { place: "the web step's start", file: "web-step.ts", times: 1,
    reads: /const stops = \(error: unknown\): boolean => isPlannedStop\(error\) \|\| rest\.abandon\?\.\(error\) === true;/gu },
  { place: "the judging step", file: "engine-judging.ts", times: 1,
    reads: /const ENDS_THIS_COPY: ReadonlySet<string> = new Set\(\[[^\]]*\.\.\.PLANNED_STOP_CODES,/gu }
];

describe("every place reads the one list", () => {
  it.each(PLACES)("$place ($file)", ({ file, reads, times }) => {
    expect(code(file).match(reads) ?? []).toHaveLength(times);
  });

  it("no place reads it that is not named above", () => {
    const uses = (file: string): number => (code(file).match(/\b(?:isPlannedStop|isPlannedStopResult|plannedStopOf)\(|\.\.\.PLANNED_STOP_CODES|kind: PlannedStopResult/gu) ?? []).length;
    const named = new Map<string, number>();
    for (const { file, times } of PLACES) named.set(file, (named.get(file) ?? 0) + times);
    const found = readdirSync(join(process.cwd(), RUNNER)).filter((file) => file.endsWith(".ts") && file !== "planned-stops.ts")
      .flatMap((file) => uses(file) === 0 ? [] : [[file, uses(file)] as const]);
    expect(new Map(found)).toEqual(named);
  });

  it("no file of the runner names the month's stop on its own, beside the two that own it and the lists other programs read as text", () => {
    for (const file of readdirSync(join(process.cwd(), RUNNER)).filter((name) => name.endsWith(".ts"))) {
      if (["planned-stops.ts", "month-pause.ts", "recorded-codes.ts"].includes(file)) continue;
      const own = file === "index.ts" ? code(file).replace(/const KNOWN_DOMAIN_CODES[\s\S]*?\]\);/u, "") : code(file);
      expect(own.match(/RUN_MONTH_PAUSED|isMonthPausedStop|"MONTH_PAUSED"/gu) ?? [], file).toEqual([]);
    }
  });

  it("every list of the stops that end a copy holds the planned ones too", () => {
    // A retiring release is on each such list, so a new list that forgets the planned stops is found by it.
    for (const file of readdirSync(join(process.cwd(), RUNNER)).filter((name) => name.endsWith(".ts") && name !== "recorded-codes.ts")) {
      const source = file === "index.ts" ? code(file).replace(/const KNOWN_DOMAIN_CODES[\s\S]*?\]\);/u, "") : code(file);
      for (const { index } of source.matchAll(/"RUNNER_RETIRING"/gu)) {
        if (/(?:new TypedDomainError\(|event: )$/u.test(source.slice(0, index))) continue;
        expect(source.slice(Math.max(0, index - 700), index + 300), `${file} at ${String(index)}`).toMatch(/PLANNED_STOP_CODES|isPlannedStop\(/u);
      }
    }
  });

  it("the lists other programs read as text name every planned stop", () => {
    for (const stop of PLANNED_STOP_CODES) {
      expect(RECORDED_CODES.has(stop), stop).toBe(true);
      for (const file of ["apps/runner/src/index.ts", "apps/api/src/index.ts"]) expect(alphabetOf(file), file).toContain(`"${stop}"`);
    }
  });
});

describe("a stop added to the list is known at once", () => {
  const LIST = "../../apps/runner/src/planned-stops.js";
  afterEach(() => { vi.doUnmock(LIST); vi.resetModules(); });

  it("by the review, the retry, the skipped turn, the unsaved turn and the judging step", async () => {
    vi.resetModules();
    vi.doMock(LIST, async () => {
      const { TypedDomainError: Typed } = await import("@debateai/kernel");
      const codes = ["RUN_MONTH_PAUSED", "RUN_ADDED_STOP"];
      return { PLANNED_STOP_CODES: codes, isPlannedStop: (error: unknown) => error instanceof Typed && codes.includes(error.code),
        plannedStopOf: () => null, isPlannedStopResult: () => false };
    });
    const { TypedDomainError: Typed } = await import("@debateai/kernel");
    const { reviewFailureOutcome, runFailureRetriesOnce } = await import("../../apps/runner/src/index.js");
    const { ownErrorSkipsOneAi, saveFailureSkipsOneTurn } = await import("../../apps/runner/src/own-error-skip.js");
    const { endsThisCopy } = await import("../../apps/runner/src/engine-judging.js");
    const said = (name: string) => {
      const error = new Typed(name, "x");
      return [reviewFailureOutcome(error).kind, runFailureRetriesOnce(error), ownErrorSkipsOneAi(error), saveFailureSkipsOneTurn(error), endsThisCopy(error)];
    };
    expect(said("RUN_ADDED_STOP")).toEqual(["RETHROW", false, false, false, true]);
    expect(said("RUN_MONTH_PAUSED")).toEqual(["RETHROW", false, false, false, true]);
    // The same code when it is on no list: taken for a failure at each of these places.
    expect(said("RUN_NEVER_ADDED")).toEqual(["UNAVAILABLE", true, true, true, false]);
  }, 120_000);
});
