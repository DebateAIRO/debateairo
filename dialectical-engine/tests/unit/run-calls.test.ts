import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PublicDebateSchema, PublicRunCallsSchema, RunCallsSchema, type RunCalls } from "@debateai/contract";
import { callPlaceOf, callSiteOfTry, runCallsOf } from "@debateai/serve";

/*
 * How many AI calls a debate's paths made, and what for (packages/serve run-calls.ts). The fixture is the call sites of every
 * model-call try of one r38 practice debate (Plus, 5 paths, web on), oldest first; its numbers were checked by hand against
 * the shape of that debate: 5 points per path, 3 graders per point, one check per point.
 */

const RUN = "7fcd7ff8-ef1c-4969-afc6-5a7bcf272bf2";
const NODE = "48b9ad3b-7be4-4ffb-ad89-6e0baa7d45f4";
const none = (): number | null => null;

function counted(calls: RunCalls): Record<string, string> {
  const line = (counts: RunCalls["whole"]): string => counts.map((one) => `${one.kind} ${one.calls}+${one.retries}`).join(", ");
  return Object.fromEntries([...calls.paths.map((path) => [path.path_id, line(path.counts)]), ["whole", line(calls.whole)]]);
}

describe("each call site's kind and path", () => {
  const cases: readonly (readonly [string, string, number | null])[] = [
    ["WEB:plan:1", "WEB", 0],
    ["WEB:plan:5:seat:runnerUp", "WEB", 4],
    ["WEB:plan", "WEB", null],
    ["WEB:read1:0:2", "WEB", 0],
    ["WEB:pick:3", "WEB", 3],
    ["WEB:read-top:4:2", "WEB", 4],
    ["WEB:prepick:2", "WEB", 2],
    ["JUDGE", "ARGUING", 0],
    ["JUDGE:root:secondary", "ARGUING", 1],
    ["JUDGE:root:4", "ARGUING", 4],
    ["JUDGE:critic:root3:r1:p17", "ARGUING", 3],
    ["JUDGE:defender:root0:r2:p6", "ARGUING", 0],
    ["JUDGE:cross-root:2->0", "ARGUING", 2],
    [`JUDGE:review:${NODE}`, "CHECKING", 1],
    [`JUDGE:review:catch-up:inv-1:${NODE}`, "CHECKING", 1],
    ["PANEL:root:preview:deepseek-v4-1-flash", "SCORING", 0],
    ["PANEL:JUDGE:root:secondary:preview:claude-haiku-5-5", "SCORING", 1],
    ["PANEL:JUDGE:critic:root4:r1:p23:preview:mimo-v2-6-pro", "SCORING", 4],
    ["PANEL:path:b3:r1:preview:claude-haiku-5-5", "SCORING", 2],
    ["PANEL:path:root1:r2:preview:claude-haiku-5-5", "SCORING", 1],
    ["PATH_OUTCOME:WRITER:2:1", "SUMMING", 1],
    ["PATH_OUTCOME:CHECKER:5:1:BACKUP", "SUMMING", 4],
    ["REPAIR:STRUCTURE:PATH_OUTCOME:CHECKER:5:1", "SUMMING", 4],
    ["PATH_REWRITE:SUGGEST:3", "SUMMING", 2],
    ["PATH_REWRITE:SUGGEST:96", "SUMMING", null],
    ["COMPOSER:SYNTHESIZER:RETRY:2", "ANSWER", null],
    ["POST_COMPOSE_R9:EVALUATOR:2", "ANSWER", null],
    ["STORY:STORYTELLER:1", "STORY", null],
    ["VERDICT:investigate:2", "OTHER", null],
    ["MAP:gap-paths:1", "OTHER", null],
    ["SOMETHING:NEW:3", "OTHER", null]
  ];
  it.each(cases)("%s is %s on place %s", (key, kind, pathAt) => {
    const place = callPlaceOf(key, (nodeId) => (nodeId === NODE ? 1 : null));
    expect({ kind: place.kind, pathAt: place.pathAt }).toEqual({ kind, pathAt });
  });

  it("names a place only for one of the eight paths", () => {
    expect(callPlaceOf("WEB:plan:9", none).pathAt).toBeNull();
    expect(callPlaceOf("WEB:plan:0", none).pathAt).toBeNull();
    expect(callPlaceOf("JUDGE:root:8", none).pathAt).toBeNull();
    expect(callPlaceOf(`JUDGE:review:${NODE}`, none).pathAt).toBeNull();
  });

  it("files a retry, a backup, a repair and a seat under the call site they try again", () => {
    expect(callSiteOfTry("REPAIR:STRUCTURE:PATH_OUTCOME:CHECKER:5:1")).toBe("PATH_OUTCOME:CHECKER:5:1");
    expect(callSiteOfTry("PATH_OUTCOME:CHECKER:5:1:BACKUP")).toBe("PATH_OUTCOME:CHECKER:5:1");
    expect(callSiteOfTry("WEB:plan:2:seat:runnerUp")).toBe("WEB:plan:2");
    expect(callSiteOfTry("COMPOSER:SYNTHESIZER:RETRY:2")).toBe(callSiteOfTry("COMPOSER:SYNTHESIZER:INITIAL:1"));
    // Each grader of a point is its own call.
    expect(callSiteOfTry("PANEL:JUDGE:root:2:preview:a")).not.toBe(callSiteOfTry("PANEL:JUDGE:root:2:preview:b"));
  });
});

describe("a debate's calls", () => {
  it("counts the first try at a call site as the call and every later try as a retry", () => {
    const calls = runCallsOf({
      runRef: RUN,
      tries: ["JUDGE:root:2", "JUDGE:root:2", "PATH_OUTCOME:CHECKER:3:1", "PATH_OUTCOME:CHECKER:3:1:BACKUP", "STORY:CHECKER:1"]
        .map((callSiteKey) => ({ callSiteKey })),
      pathOfNode: none
    });
    expect(counted(calls)).toEqual({ b3: "ARGUING 1+1, SUMMING 1+1", whole: "STORY 1+0" });
  });

  it("counts every try of the practice debate, each path's by kind, in the kinds' order", () => {
    const fixture = JSON.parse(readFileSync(new URL("../fixtures/run-calls/plus-five-paths.json", import.meta.url), "utf8")) as {
      tries: string[]; rootPlaceOf: Record<string, number>;
    };
    const calls = runCallsOf({
      runRef: RUN,
      tries: fixture.tries.map((callSiteKey) => ({ callSiteKey })),
      pathOfNode: (nodeId) => fixture.rootPlaceOf[nodeId] ?? null
    });
    expect(counted(calls)).toEqual({
      b1: "WEB 7+0, ARGUING 5+0, SCORING 15+0, CHECKING 5+0, SUMMING 3+0",
      b2: "WEB 7+0, ARGUING 5+0, SCORING 15+0, CHECKING 5+0, SUMMING 3+0",
      b3: "WEB 6+0, ARGUING 5+1, SCORING 15+3, CHECKING 5+0, SUMMING 3+0",
      b4: "WEB 6+0, ARGUING 5+2, SCORING 15+1, CHECKING 5+0, SUMMING 5+1",
      b5: "WEB 4+0, ARGUING 5+1, SCORING 15+2, CHECKING 5+0, SUMMING 3+3",
      whole: "ANSWER 3+3, STORY 3+0, OTHER 3+0"
    });
    const all = [...calls.paths.flatMap((path) => path.counts), ...calls.whole].reduce((sum, one) => sum + one.calls + one.retries, 0);
    expect(all).toBe(fixture.tries.length);
    expect(RunCallsSchema.parse(calls)).toEqual(calls);
  });

  it("is an empty count for a debate with no calls yet", () => {
    expect(runCallsOf({ runRef: RUN, tries: [], pathOfNode: none })).toEqual({ run_ref: RUN, paths: [], whole: [] });
  });
});

describe("the shapes", () => {
  it("refuses a kind with no calls, a kind twice or out of order, and paths out of order", () => {
    const one = { kind: "WEB", calls: 1, retries: 0 };
    expect(RunCallsSchema.safeParse({ run_ref: RUN, paths: [], whole: [{ kind: "WEB", calls: 0, retries: 0 }] }).success).toBe(false);
    expect(RunCallsSchema.safeParse({ run_ref: RUN, paths: [], whole: [one, one] }).success).toBe(false);
    expect(RunCallsSchema.safeParse({ run_ref: RUN, paths: [], whole: [{ ...one, kind: "STORY" }, one] }).success).toBe(false);
    expect(PublicRunCallsSchema.safeParse({ paths: [{ path_id: "b2", counts: [one] }, { path_id: "b1", counts: [one] }] }).success).toBe(false);
    expect(PublicRunCallsSchema.safeParse({ paths: [{ path_id: "b1", counts: [one] }], whole: [] }).success).toBe(false);
  });

  it("lets a shared debate carry its paths' calls, and one published before them still parses", () => {
    const calls = PublicDebateSchema.shape.calls;
    expect(calls.safeParse(undefined).success).toBe(true);
    expect(calls.safeParse({ paths: [{ path_id: "b1", counts: [{ kind: "ARGUING", calls: 5, retries: 1 }] }] }).success).toBe(true);
  });
});
