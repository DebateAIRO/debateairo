import type { CallCount, RunCalls } from "../../packages/contract/src/run-calls.js";

/*
 * GET /v1/runs/{id}/calls in the mock: each path's AI calls and the debate's own, as the API counts them. The counts are
 * those of a real r38 practice debate (Plus, 5 paths, web on: tests/fixtures/run-calls/plus-five-paths.json, counted by
 * tests/unit/run-calls.test.ts). A debate with more paths repeats them; a dig gets its first paths' counts.
 */

const c = (kind: CallCount["kind"], calls: number, retries = 0): CallCount => ({ kind, calls, retries });

const PATHS: readonly (readonly CallCount[])[] = [
  [c("WEB", 7), c("ARGUING", 5), c("SCORING", 15), c("CHECKING", 5), c("SUMMING", 3)],
  [c("WEB", 7), c("ARGUING", 5), c("SCORING", 15), c("CHECKING", 5), c("SUMMING", 3)],
  [c("WEB", 6), c("ARGUING", 5, 1), c("SCORING", 15, 3), c("CHECKING", 5), c("SUMMING", 3)],
  [c("WEB", 6), c("ARGUING", 5, 2), c("SCORING", 15, 1), c("CHECKING", 5), c("SUMMING", 5, 1)],
  [c("WEB", 4), c("ARGUING", 5, 1), c("SCORING", 15, 2), c("CHECKING", 5), c("SUMMING", 3, 3)]
];
const WHOLE: readonly CallCount[] = [c("ANSWER", 3, 3), c("STORY", 3), c("OTHER", 3)];

/** The calls of a settled debate with these paths (b1, b2…); a dig's whole-dig calls are its rewrite's. */
export function mockRunCalls(runRef: string, pathIds: readonly string[], dig: boolean): RunCalls {
  return {
    run_ref: runRef,
    paths: pathIds.map((pathId, at) => ({ path_id: pathId, counts: [...PATHS[at % PATHS.length]!] })),
    whole: dig ? [c("SUMMING", 2), c("OTHER", 1)] : [...WHOLE]
  };
}
