import { CALL_KINDS, type CallCount, type PublicDigCalls, type RunCalls, type RunTotals } from "../../packages/contract/src/run-calls.js";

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

/**
 * The totals line's counts for a debate and the digs below it (each one's calls as above, the run first): every call and
 * retry, five makers on a debate that looked things up and three on one that did not, three searches per path that read
 * the web and one page read per web call, and the first run's own searches counted apart.
 */
export function mockRunTotals(runs: readonly RunCalls[], firstIsDig = false): RunTotals {
  const all = runs.flatMap((run) => [...run.paths.flatMap((path) => path.counts), ...run.whole]);
  const web = runs.flatMap((run) => run.paths.flatMap((path) => path.counts.filter((one) => one.kind === "WEB")));
  const webPathsOf = (run: RunCalls): number => run.paths.filter((path) => path.counts.some((one) => one.kind === "WEB")).length;
  const webPaths = runs.reduce((sum, run) => sum + webPathsOf(run), 0);
  return {
    ais: web.length > 0 ? 5 : 3,
    calls: all.reduce((sum, one) => sum + one.calls + one.retries, 0),
    searches: webPaths * 3,
    pages: web.reduce((sum, one) => sum + one.calls, 0),
    digs: Math.max(runs.length - 1, 0),
    // The first run's own searches, apart from its digs', as the API counts them: not for a run that is itself a dig.
    ...(firstIsDig ? {} : { first_searches: runs[0] === undefined ? 0 : webPathsOf(runs[0]) * 3 })
  };
}

/** A dig's own calls as a public page shows them under the dig: its paths' and its own added up by kind, and their total. */
export function mockDigCalls(run: RunCalls): PublicDigCalls {
  const all = [...run.paths.flatMap((path) => path.counts), ...run.whole];
  const counts = CALL_KINDS.flatMap((kind) => {
    const of = all.filter((one) => one.kind === kind);
    return of.length === 0 ? [] : [{ kind, calls: of.reduce((sum, one) => sum + one.calls, 0), retries: of.reduce((sum, one) => sum + one.retries, 0) }];
  });
  return { total: counts.reduce((sum, one) => sum + one.calls + one.retries, 0), counts };
}
